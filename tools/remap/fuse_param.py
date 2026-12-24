# Fuselage parametrisation of NVAN texels: zs (m aft of nose tip) and s (signed arc length from the crown, + = port/left).
import sys, numpy as np
from scipy.spatial import cKDTree

NOSE_Z = 15.74  # msfs z of the nose tip

def strips(res):
    # rows of the four side strips (crown at the top row, keel at the bottom), and side sign (+1 port)
    f = res / 4096
    return [(0, 922 * f, +1), (922 * f, 1843 * f, +1), (1843 * f, 2765 * f, -1), (2765 * f, 3686 * f, -1)]

def param(res):
    d = np.load(f'g_a320_fuselage_{res}.npz')
    pos, node, names = d['pos'], d['node'], list(d['names'])
    fus = names.index('fuselage')
    zs = np.full((res, res), np.nan, np.float32); s = np.full((res, res), np.nan, np.float32)
    T = np.zeros((res, res, 3), np.float32)
    gapped = np.zeros((res, res), bool)   # ds/dposition: unit tangent round the fuselage, in the direction s grows
    for r0, r1, sign in strips(res):
        r0, r1 = int(round(r0)), int(round(r1))
        for u in range(res):
            col = node[r0:r1, u] == fus
            if col.sum() < 8: continue
            P = pos[r0:r1, u][col].astype(np.float64)
            rows = np.nonzero(col)[0]
            # cumulative arc length down the column; gaps (other parts drawn over) are bridged by the straight chord
            seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
            seg = np.minimum(seg, np.median(seg) * 3 * np.maximum(np.diff(rows), 1))
            cum = np.concatenate([[0], np.cumsum(seg)])
            # arc from the crown: the top row is the crown when the strip starts there
            top_gap = rows[0] * np.median(seg)
            arc = cum + top_gap
            zs[r0 + rows, u] = NOSE_Z - P[:, 2]
            s[r0 + rows, u] = sign * arc
            # texels past a bridged gap (a door or hatch hole in the column) have an arc that is only approximate
            gapped[r0 + rows, u] = np.concatenate([[False], np.cumsum(np.diff(rows) > 3) > 0])
            if len(rows) > 2:
                g = np.gradient(P, cum, axis=0) if np.all(np.diff(cum) > 0) else np.gradient(P, axis=0)
                g = g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)
                T[r0 + rows, u] = sign * g
    have = ~np.isnan(zs)
    # every other fuselage-sheet texel (doors and hatches are separate parts over holes in the skin) keeps its own
    # station; its arc is measured along the cross-section's outline, rebuilt from every surface point at that
    # station (skin and doors alike), and lined up with the skin's arc
    exact = have & ~gapped           # skin arcs to line the outline up with (no hole bridged above them)
    other = (node >= 0) & ~have
    allp = pos[node >= 0].astype(np.float64); allz = NOSE_Z - allp[:, 2]
    Ps = pos[exact].astype(np.float64); Ss = s[exact].astype(np.float64); Zs = zs[exact].astype(np.float64)
    Po = pos[other].astype(np.float64); Zo = NOSE_Z - Po[:, 2]
    BIN = 0.04; NA = 720
    ba = np.round(allz / BIN).astype(int); bs = np.round(Zs / BIN).astype(int); bo = np.round(Zo / BIN).astype(int)
    so = np.full(len(Po), np.nan)
    grid = np.linspace(0, np.pi, NA)
    for b in np.unique(bo):
        oi = np.nonzero(bo == b)[0]
        ai = np.nonzero(np.abs(ba - b) <= 1)[0]; si = np.nonzero(np.abs(bs - b) <= 1)[0]
        if len(si) < 20: continue
        yc = 0.5 * (allp[ai, 1].max() + allp[ai, 1].min())
        for xs in (+1, -1):
            A = allp[ai][np.sign(allp[ai, 0]) == xs]
            sk = si[np.sign(Ps[si, 0]) == xs]
            o = oi[np.sign(Po[oi, 0]) == xs]
            if len(o) == 0 or len(sk) < 10 or len(A) < 20: continue
            th = lambda P: np.arctan2(np.abs(P[:, 0]), -(P[:, 1] - yc))
            r = lambda P: np.hypot(P[:, 0], P[:, 1] - yc)
            tA, rA = th(A), r(A)
            k = np.clip((tA / np.pi * (NA - 1)).round().astype(int), 0, NA - 1)
            sums = np.bincount(k, rA, NA); cnt = np.bincount(k, None, NA)
            have_g = cnt > 0
            if have_g.sum() < 10: continue
            rg = np.interp(grid, grid[have_g], sums[have_g] / cnt[have_g])
            # light smoothing of the outline
            rg = np.convolve(np.pad(rg, 3, mode='edge'), np.ones(7) / 7, mode='valid')
            x = rg * np.sin(grid); y = -rg * np.cos(grid)
            cum = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])   # arc from the keel
            # skin arc s grows from the crown; sign gives the side
            sgn = np.sign(np.median(Ss[sk]))
            arc_sk = np.interp(th(Ps[sk]), grid, cum)
            # s = sgn * (C - arc_from_keel)
            C = np.median(np.abs(Ss[sk]) + arc_sk)
            so[o] = sgn * (C - np.interp(th(Po[o]), grid, cum))
    miss = np.isnan(so)
    if miss.any():
        _, idx = cKDTree(Ps).query(Po[miss]); so[miss] = Ss[idx]
    zs[other] = Zo; s[other] = so
    np.savez_compressed(f'fuse_param_{res}.npz', zs=zs, s=s, strip=have)
    # report half circumference along the aircraft
    for z in range(0, 38, 3):
        m = have & (np.abs(zs - z) < 0.1)
        print('zs %4.1f  half circumference %.2f' % (z, np.abs(s[m]).max() if m.any() else -1))
    # windows: centres of the cabin window seal rings
    return pos, node, names, zs, s

if __name__ == '__main__':
    param(int(sys.argv[1]))
