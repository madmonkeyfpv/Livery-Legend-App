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
    have = ~np.isnan(zs)
    # every other fuselage-sheet texel takes the parameters of the nearest strip texel in 3D
    tree = cKDTree(pos[have])
    other = (node >= 0) & ~have
    _, idx = tree.query(pos[other])
    zs[other] = zs[have][idx]; s[other] = s[have][idx]
    np.savez_compressed(f'fuse_param_{res}.npz', zs=zs, s=s, strip=have)
    # report half circumference along the aircraft
    for z in range(0, 38, 3):
        m = have & (np.abs(zs - z) < 0.1)
        print('zs %4.1f  half circumference %.2f' % (z, np.abs(s[m]).max() if m.any() else -1))
    # windows: centres of the cabin window seal rings
    return pos, node, names, zs, s

if __name__ == '__main__':
    param(int(sys.argv[1]))
