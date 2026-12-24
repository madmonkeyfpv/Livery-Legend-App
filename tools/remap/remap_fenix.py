# Build NVAN <- Fenix A320 lookup maps: for each NVAN sheet texel, which Fenix texture and where.
import sys, numpy as np
from scipy.spatial import cKDTree
from scipy import ndimage as ndi

FENIX_SHEETS = ['A320_FUSE_1_ALBD', 'A320_FUSE_2_ALBD', 'A320_FUSE_3_ALBD', 'A320_TAIL_ALBD', 'A32X_WING_ALBD', 'A320_CFM_COWLING_ALBD']
SRC = 8192.0

# ---- fuselage: cylinder unwrap, crown on the middle row, starboard turned 180° above, port below; belly in its own band
F_KU = 626.0            # px per metre along the fuselage
F_KS = 558.0            # px per metre around it
F_CROWN = 3146.0        # crown row
F_KEEL = 7220.0         # belly band centre row
F_Z0 = [0.7575, 12.137, 24.527]   # station at x = 0 of each fuselage sheet
F_SPLIT = [13.6, 24.9]
F_A_MAX = 2714.0        # px from the crown to the main band's edge where the fuselage is a full cylinder

def run_extent(col, start, step, gap):
    """From row `start`, walk in `step` direction through True texels, bridging gaps up to `gap`; return last True row."""
    n = len(col); r = start; last = start if col[start] else None; miss = 0
    while 0 <= r < n:
        if col[r]: last = r; miss = 0
        else:
            miss += 1
            if miss > gap: break
        r += step
    return last

def extents(masks):
    ext = {}
    for i in range(3):
        A, B = masks[f'A{i}'], masks[f'B{i}']
        B = B.copy(); B[:780] = False
        e = np.full((1024, 4), np.nan)
        for c in range(1024):
            t = run_extent(A[:, c], int(F_CROWN / 8), -1, 40)
            b = run_extent(A[:, c], int(F_CROWN / 8), +1, 40)
            bt = run_extent(B[:, c], int(F_KEEL / 8), -1, 6)
            bb = run_extent(B[:, c], int(F_KEEL / 8), +1, 6)
            e[c] = [t if t is not None else np.nan, b if b is not None else np.nan,
                    bt if bt is not None else np.nan, bb if bb is not None else np.nan]
        e = e * 8 + np.array([0, 8, 0, 8])
        ext[i] = e
    return ext

def fuselage(res):
    masks = np.load('fenix_masks.npz')
    ext = extents(masks)
    p = np.load(f'fuse_param_{res}.npz'); zs, s = p['zs'], p['s']
    g = np.load(f'g_a320_fuselage_{res}.npz'); pos, node = g['pos'], g['node']
    st = p['strip']
    zb = np.round(zs[st] * 10).astype(int); hs = np.abs(s[st])
    hmax = np.zeros(zb.max() + 2); np.maximum.at(hmax, zb, hs)
    ok = ~np.isnan(zs) & (node >= 0)
    H = np.zeros_like(zs)
    H[ok] = hmax[np.clip(np.round(zs[ok] * 10).astype(int), 0, len(hmax) - 1)]
    sheet = np.where(zs < F_SPLIT[0], 0, np.where(zs < F_SPLIT[1], 1, 2)); sheet[~ok] = 0
    u = (zs - np.array(F_Z0)[sheet]) * F_KU
    col = np.clip((u / 8).astype(int), 0, 1023); col[~ok] = 0
    E = np.stack([ext[i] for i in range(3)])[sheet, col]     # (.., 4): A top, A bottom, B top, B bottom (8k rows)
    # band A, walking out from the crown, counting only island texels so the cuts between lobes take no arc
    cr = int(F_CROWN / 8)
    Am = np.stack([masks[f'A{i}'] for i in range(3)])
    Up = np.cumsum(Am[:, cr::-1, :], axis=1)          # (3, cr+1, 1024): texels in rows cr..cr-j
    Dn = np.cumsum(Am[:, cr:, :], axis=1)
    jt = np.clip(cr - (E[..., 0] / 8).astype(int), 0, cr)
    jb = np.clip((E[..., 1] / 8).astype(int) - cr, 0, Dn.shape[1] - 1)
    jt[~ok] = 0; jb[~ok] = 0
    cnt_st = Up[sheet, jt, col] * 8.0; cnt_po = Dn[sheet, jb, col] * 8.0
    a_side = np.minimum(np.where(s >= 0, cnt_po, cnt_st), F_A_MAX) - 48
    # px per metre around: Fenix's density along the barrel, scaled with how much texture each column has where it tapers
    total = cnt_st + cnt_po
    R = total / np.maximum(2 * H, 1e-3)
    mid = ok & (zs > 8) & (zs < 24) & np.isfinite(R)
    kk = F_KS * R / np.median(R[mid])
    k = np.where(np.isfinite(kk) & (zs >= 29.0), np.minimum(kk, F_KS), F_KS)
    k = np.where(a_side > H * k, a_side / np.maximum(H, 1e-3), k)
    sp = np.abs(s) * k
    inA = sp <= a_side
    need = np.clip(sp / 8.0, 0, None)
    lo = np.zeros(zs.shape, int); hi = np.where(s >= 0, jb, jt)
    for _ in range(10):
        mid = (lo + hi) // 2
        val = np.where(s >= 0, Dn[sheet, np.minimum(mid, Dn.shape[1] - 1), col], Up[sheet, np.minimum(mid, cr), col])
        go = val < need
        lo = np.where(go, mid + 1, lo); hi = np.where(go, hi, mid)
    jj = lo
    jm = np.maximum(jj - 1, 0)
    base = np.where(s >= 0, Dn[sheet, np.minimum(jm, Dn.shape[1] - 1), col], Up[sheet, np.minimum(jm, cr), col])
    frac = np.clip(need - base, 0, 1)
    off = np.where(zs < 29.0, sp, (jj - 1 + frac) * 8.0)   # lobes only split apart on the tail cone
    vA = F_CROWN + np.sign(s) * off
    # belly band: same density, keel on its centre row, port below it
    # the belly band's half-width: about 1.5 m of arc along the barrel, tapering to a point at the tail cone tip
    hw = np.full(zs.shape, 820.0)
    tip = (sheet == 2) & (u > 4000)
    hw[tip] = np.minimum(820.0, 718.0 * (7900.0 - u[tip]) / 3900.0 - 30)
    hw = np.maximum(hw, 0)
    arcA = np.minimum(a_side / k, H)
    d = np.clip((H - np.abs(s)) / np.maximum(H - arcA, 1e-3), 0, 1)
    vB = F_KEEL + np.sign(s) * d * hw
    v = np.where(inA, vA, vB)
    # valid only where the texel lands on the right island
    mi = np.clip((v / 8).astype(int), 0, 1023)
    Bm = np.stack([masks[f'B{i}'] for i in range(3)])
    onA = Am[sheet, mi, col]; onB = Bm[sheet, mi, col]
    valid = ok & np.where(inA, onA, onB) & ~np.isnan(v)
    # nose (cockpit windows, radome) and tail cone tip are cut into loose pieces: only the crown strip maps directly,
    # the rest takes the paint of the nearest mapped skin
    valid &= (zs >= 4.2)   # the nose is cut into small pieces: carry the skin just aft of it forward
    valid &= ~(tip & ~inA & (hw < 120))
    valid &= ~(tip & ~inA & (np.minimum(cnt_po, cnt_st) < 0.5 * np.maximum(cnt_po, cnt_st)))   # a lobe cut short by packed parts   # past the belly band's point: take the neighbouring skin
    # the belly band's ends are pieces too
    pass
    valid &= (u > 4) & (u < SRC - 4) & (v > 4) & (v < SRC - 4)
    out = np.full((res, res, 3), np.nan, np.float32)
    out[..., 0] = np.where(valid, sheet, -1)
    out[..., 1] = u / SRC; out[..., 2] = v / SRC
    print('fuselage valid %.3f of covered' % (valid.sum() / ok.sum()))
    return fill(out, pos, node >= 0, rows=int(3686 * res / 4096))

def fill(out, pos, have, rows=None):
    """Texels on the aircraft without a mapping take the mapping of the nearest mapped texel in 3D;
    texels of the sheet that are not on the aircraft (holes, gaps) take the nearest one in the sheet."""
    valid = out[..., 0] >= 0
    need = have & ~valid
    if need.any() and valid.any():
        _, idx = cKDTree(pos[valid]).query(pos[need])
        out[need] = out[valid][idx]
    valid = out[..., 0] >= 0
    if rows:
        region = np.zeros(valid.shape, bool); region[:rows] = True
        need = region & ~valid
        if need.any():
            _, (iy, ix) = ndi.distance_transform_edt(~valid, return_indices=True)
            out[need] = out[iy[need], ix[need]]
    return out

if __name__ == '__main__':
    res = int(sys.argv[1])
    np.save(f'map_fenix_a320_fuselage_{res}.npy', fuselage(res))
