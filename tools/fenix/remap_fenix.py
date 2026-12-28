import os
# Build NVAN <- Fenix A320 lookup maps: for each NVAN sheet texel, which Fenix texture and where.
import sys, numpy as np
from scipy.spatial import cKDTree
from scipy import ndimage as ndi

NOSE_PAINT = os.environ.get('NOSE_PAINT')
FENIX_SHEETS = ['A320_FUSE_1_ALBD', 'A320_FUSE_2_ALBD', 'A320_FUSE_3_ALBD', 'A320_TAIL_ALBD', 'A32X_WING_ALBD', 'A320_CFM_COWLING_ALBD']
SRC = 8192.0

# ---- fuselage: cylinder unwrap, crown on the middle row, starboard turned 180° above, port below; belly in its own band
F_KU = 626.0            # px per metre along the fuselage
F_KS = 558.0            # px per metre around it
F_CROWN = 3146.0        # crown row
F_KEEL = 7220.0         # belly band centre row
F_Z0 = [0.7575, 12.137, 24.527]   # station at x = 0 of each fuselage sheet
F_SPLIT = [13.6, 24.9]
F_NOSE_OFF = ([0.0, 5.87, 6.62, 99.0], [0.62, 0.62, 0.0, 0.0])   # m added to the station on sheet 1 (see fuselage())
NOSE_CUT = 3.6          # m from the nose tip: forward of this the Fenix nose is in loose pieces (bar the side pieces under the cheatline)
NOSE_BELLY_CUT = float(os.environ.get('NOSE_BELLY_CUT', '1.7'))   # m: the belly piece maps directly aft of this
BAND_CUT = 3.35
BELLY_NOSE_EXTRA = float(os.environ.get('BELLY_NOSE_EXTRA', '0.27'))   # belly piece: 0.62 m x (1 + this) less than the side pieces' offset
NOSE_CUT2 = 4.4         # behind the cockpit side windows, forward of the first door
NOSE_STATIONS = [3.6, 3.8, 4.0, 4.2, 4.4, 5.8, 6.0, 6.2]   # where the nose takes its paint from, first that is plain paint
F_A_MAX = 2714.0        # px from the crown to the main band's edge where the fuselage is a full cylinder
# Sheets 1 and 2 overlap: a livery's paint on sheet 2 is its sheet 1 paint moved 7558 px (8k) left, on every Fenix
# livery (measured on BA, Iberia and Air France). F_Z0 puts each sheet on NVAN's windows, which agree to 2 cm forward
# of the overwing exits and aft of them, but between them Fenix's paint runs 0.69 m longer than NVAN's fuselage:
# Fenix has a cabin window more just ahead of exit 1 (paint 8405) and its exits sit further apart. Switching sheets at
# one station drops those 0.69 m of paint (a title's letter). Instead the paint runs on as one strip ART (sheet 1 px,
# sheet 2 = ART - 7558) and NVAN's stations take it up: in the window row window for window, skipping Fenix's extra
# window between NVAN's last window and exit 1; elsewhere evenly from the window at 10.46 m to exit 1, so lettering
# stays whole (15 % narrower there). Both meet on NVAN's exits (Fenix paint 8922 and 9448).
F_OVERLAP12 = 7558.0
ART_SMOOTH = ([10.46, 14.43, 15.28, 15.79], [None, 8922.0, 9448.0, None])
ART_WINDOW = ([13.66, 13.87, 13.8701, 14.43, 15.28, 15.79], [None, None, 8571.4, 8922.0, 9448.0, None])
BELLY_K, BELLY_SHIFT = 720.0, 0.40              # tail cone belly piece: px per metre lateral, station shift (m)
WIN_Y, WIN_FULL, WIN_BLEND = 1.266, 0.19, 0.25    # NVAN's window line: height and the band that keeps window alignment
# (blend 0.19-0.25 m: above the window frames, 0.16 m, and below the lowest title paint, Air France's at 0.267 m;
# at 0.24-0.32 the blend sheared the feet of "RANCE" into smudges)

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
        if i == 2:
            # on the tail cone the side panels end in a navy sliver too thin for the 1k masks (they lose it and jump
            # 0.4 m up the side): measure the panels' keel-side edges on the full-size sheet instead
            te, be = cone_edges()
            for c in range(300, 1000):
                if te[c] > 0: e[c, 0] = te[c]
                if be[c] > 0: e[c, 1] = be[c]
        ext[i] = e
    return ext

# how far short of the belly piece's tabled edge (8k px) Iberia's red stops, per side, at these u (8k)
HW_U8 = [1600, 1920, 2240, 2560, 2880, 3200, 3520, 3840, 4160, 4480, 4800, 5120, 5440, 5760]
HW_SHORT_STBD = [0, 0, 1, 9, 5, 3, 4, 2, 1, 3, 5, 7, 8, 6]
HW_SHORT_PORT = [12, 13, 18, 26, 22, 20, 21, 19, 18, 20, 22, 24, 25, 24]

def cone_edges():
    """Starboard (top) and port (bottom) keel-side edges of the side panels on the tail-cone sheet, 8k rows per 1k column."""
    S = np.asarray(np.load('fenix/A320_FUSE_3_ALBD.4096.npy', mmap_mode='r')[:, :, :3]).astype(np.float32)
    L = S.mean(2); sat = S.max(2) - S.min(2)
    piece = (L < 207) | (sat > 40)
    def walk(col, start, step, gap=3):
        r = start; last = start; miss = 0
        while 0 < r < len(col) - 1:
            r += step
            if col[r]: last = r; miss = 0
            else:
                miss += 1
                if miss > gap: break
        return last
    # the sheet's background between pieces is a light grey (L 185-216, no colour) that the walk above can bridge
    # where it sits against the panel: trim it back off, then smooth out single-column spikes along the edge
    bg = (L >= 185) & (L <= 216) & (sat < 12)
    te = np.zeros(1024); be = np.zeros(1024)
    for c in range(300, 1000):
        cc = c * 4 + 2
        col = piece[:, cc]
        if col[1000]:
            r = walk(col, 1000, -1); k = 0
            while bg[r, cc] and k < 60: r += 1; k += 1
            te[c] = r * 2
        if col[2150]:
            r = walk(col, 2150, +1); k = 0
            while bg[r, cc] and k < 60: r -= 1; k += 1
            be[c] = (r + 1) * 2
    # the edges are smooth curves: where a loose piece touches the panel the walk runs on into it for a few columns.
    # Fit a cubic with outlier rejection and replace the columns more than 3 px (4k) off it
    cs = np.arange(1024)
    for e in (te, be):
        m = e > 0
        x = cs[m]; yv = e[m]
        keep = np.ones(len(x), bool)
        for _ in range(5):
            cf = np.polyfit(x[keep], yv[keep], 3)
            keep = np.abs(np.polyval(cf, x) - yv) <= 6          # 8k rows
        fit = np.polyval(cf, x)
        e[m] = np.where(np.abs(fit - yv) <= 6, yv, fit)
    return te, be

def nose_lobes():
    """Keel-side edges (1k rows) of Fenix's navy nose side pieces under the cheatline on the first sheet, which the
    1k island masks lose behind the cockpit-window pieces: starboard walking up from row 178, port down from 609."""
    from PIL import Image
    S = np.asarray(Image.open('fenix/A320_FUSE_1_ALBD.1k.png').convert('RGB')).astype(int)
    navy = S.mean(2) < 60
    lt = np.full(1024, 999); lb = np.full(1024, -1)
    for c in range(150, 300):
        r = 178; last = r; miss = 0
        while r > 0 and miss <= 25:
            r -= 1
            if navy[r, c]: last = r; miss = 0
            else: miss += 1
        lt[c] = last
        r = 609; last = r; miss = 0
        while r < 1023 and miss <= 25:
            r += 1
            if navy[r, c]: last = r; miss = 0
            else: miss += 1
        lb[c] = last
    return lt, lb

# the belly piece's half-width on the first sheet (8k px from the keel row) at u (8k), starboard above, port below
B1_U8 = [0, 80, 160, 240, 320, 400, 480, 560, 640, 720, 800, 1200, 1600, 2000, 2400, 2800, 3600]
B1_STBD = [194, 250, 296, 338, 374, 408, 440, 470, 496, 522, 546, 654, 746, 816, 860, 884, 898]
B1_PORT = [166, 216, 260, 300, 338, 374, 408, 438, 468, 496, 524, 638, 728, 792, 836, 864, 886]
BELLY_LEVELS = (0.402, 0.482)    # BA's cheatline on the tail cone's side panels: lower and upper edge (m)

def belly_u_edges():
    """BA's red U on the belly piece (sheet 3): per u (8k), the mean offset of its inner and outer edges from the keel row."""
    S3 = np.load('fenix/A320_FUSE_3_ALBD.4096.npy', mmap_mode='r')
    band = np.asarray(S3[3200:4096, 2700:3080]).astype(int)
    red = (band[..., 0] > 130) & (band[..., 1] < 80) & (band[..., 2] < 80)
    rows = []
    for c in range(0, band.shape[1], 2):
        r = np.nonzero(red[:, c])[0] + 3200
        up, dn = r[r < 3610], r[r > 3610]
        if len(up) and len(dn) and up.max() < 3600 and dn.min() > 3620:
            rows.append((2 * (c + 2700), (2 * (3610 - up.max()) + 2 * (dn.min() - 3610)) / 2, (2 * (3610 - up.min()) + 2 * (dn.max() - 3610)) / 2))
    U = np.array(rows, float)
    # smooth along u: the U's edges are drawn curves, the 4k rows step
    for k in (1, 2): U[:, k] = np.convolve(np.pad(U[:, k], 3, mode='edge'), np.ones(7) / 7, mode='valid')
    return U

_LH = {}
def level_halfwidth(pos, zq, h):
    """NVAN's lateral half-width at height h on the lower half of the tail cone, at stations zq."""
    if h not in _LH:
        x, y, z = np.abs(pos[..., 0]).ravel(), pos[..., 1].ravel(), pos[..., 2].ravel()
        m = (np.abs(y - h) < 0.012) & (z < -13) & np.isfinite(x)
        zb = np.arange(-22.0, -12.99, 0.02)
        hwz = np.zeros(len(zb))
        idx = np.clip(np.round((z[m] + 22.0) / 0.02).astype(int), 0, len(zb) - 1)
        np.maximum.at(hwz, idx, x[m])
        hwz = ndi.maximum_filter1d(hwz, 3)
        _LH[h] = (zb, hwz)
    zb, hwz = _LH[h]
    return np.interp(zq, zb, hwz)

def fuselage(res):
    masks = dict(np.load('fenix_masks.npz'))
    ext = extents(masks)
    # the 1k island mask loses the tail cone's side panels a few rows short of the edges measured at full size: fill
    # from each edge in to the island, so a texel there lands on the panel (the fin-root cut nearer the crown stays)
    A2 = masks['A2'].copy()
    for c in range(300, 1000):
        for e, step in ((ext[2][c, 0], +1), (ext[2][c, 1] - 8, -1)):
            if not np.isfinite(e): continue
            r = int(e / 8)
            while 0 <= r < 1024 and not A2[r, c] and abs(r - int(e / 8)) < 60:
                A2[r, c] = True; r += step
    masks['A2'] = A2
    p = np.load(f'fuse_param_{res}.npz'); zs, s = p['zs'], p['s']
    g = np.load(f'g_a320_fuselage_{res}.npz'); pos, node = g['pos'], g['node']
    st = p['strip']
    zb = np.round(zs[st] * 10).astype(int); hs = np.abs(s[st])
    hmax = np.zeros(zb.max() + 2); np.maximum.at(hmax, zb, hs)
    ok = ~np.isnan(zs) & (node >= 0)
    H = np.zeros_like(zs)
    H[ok] = np.interp(zs[ok] * 10, np.arange(len(hmax)), hmax)   # smooth along the aircraft: no steps every 10 cm
    zz = np.nan_to_num(zs)
    lin1 = lambda z: (z - F_Z0[0] + np.interp(z, F_NOSE_OFF[0], F_NOSE_OFF[1])) * F_KU
    lin2 = lambda z: (z - F_Z0[1]) * F_KU + F_OVERLAP12
    def art(table):
        zt, at = table
        at = [lin1(zt[0]) if a is None and i == 0 else lin2(zt[-1]) if a is None else a for i, a in enumerate(at)]
        at = [lin1(z) if (a is None) else a for z, a in zip(zt, at)]
        return np.where(zz <= zt[0], lin1(zz), np.where(zz >= zt[-1], lin2(zz), np.interp(zz, zt, at)))
    tw = list(ART_WINDOW[1]); tw[1] = lin1(ART_WINDOW[0][1])
    a_s, a_w = art(ART_SMOOTH), art((ART_WINDOW[0], tw))
    wwin = np.clip((WIN_BLEND - np.abs(pos[..., 1] - WIN_Y)) / (WIN_BLEND - WIN_FULL), 0, 1)
    ART = a_s + (a_w - a_s) * wwin
    sheet = np.where(zs < F_SPLIT[1], np.where(ART < 7900, 0, 1), 2); sheet[~ok] = 0
    # Fenix's nose section sits 0.62 m further along its sheet than the barrel's spacing puts it: its front door outline
    # and aft cockpit window are 0.6-0.7 m aft of NVAN's at that spacing, while from the cabin windows back they agree
    # within 2 cm: NVAN has a cabin window more than Fenix between the door and the title. The offset holds past the
    # small crest just aft of Fenix's door (source 6.32-6.48 m), so the crest keeps its shape beside NVAN's door, and
    # runs out in the plain skin between it and the title (source 6.49-6.62 m), so the first letters keep theirs.
    u = np.where(sheet == 0, ART, np.where(sheet == 1, ART - F_OVERLAP12, (zs - F_Z0[2]) * F_KU))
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
    inA_arc = sp <= a_side
    # Fenix lays the side panels out by height: each row is one height on the aircraft, the same from the nose to the
    # tail cone (a livery's level lines sit on one row there), with rows spaced as the arc round the barrel. So the row
    # comes from the texel's height through the barrel's arc-for-height, not from its own arc round a tapering section.
    yw = pos[..., 1].copy()
    # forward of the door NVAN's crown drops (2.33 m at 3.6 m from the nose, 2.66 m on the barrel) while Fenix's crown
    # strip narrows with it: by height alone the roof there reads the cockpit side pieces. Above 1.2 m (clear of any
    # cheatline) heights are stretched so the crown stays on the crown: y' = 1.2 + (y - 1.2)(2.66 - 1.2)/(crown - 1.2)
    zb_ = np.round(np.nan_to_num(zs) * 10).astype(int)
    ctop = np.full(zb_.max() + 2, -9.0); np.maximum.at(ctop, zb_[ok], yw[ok])
    crown = np.interp(np.nan_to_num(zs) * 10, np.arange(len(ctop)), np.maximum.accumulate(ctop))
    stretch = ok & (zs < 6.5) & (yw > 1.2) & (crown < 2.655)
    yw[stretch] = 1.2 + (yw[stretch] - 1.2) * (2.66 - 1.2) / np.maximum(crown[stretch] - 1.2, 0.3)
    bar = ok & (zs > 7.5) & (zs < 10)
    hb = np.round(yw[bar] / 0.01).astype(int); ab = np.abs(s[bar])
    ub = np.unique(hb)
    med = np.array([np.median(ab[hb == b]) for b in ub])
    hy = ub * 0.01
    med = np.minimum.accumulate(med)                             # arc shrinks as the height rises
    Rr = np.interp(yw, hy, med) * F_KS                          # px from the crown row, for the texel's height
    # 48 px short of a panel's edge as the 1k masks find it; on the tail cone, whose edges are measured at full
    # size, 22 px, so a cheatline that runs off the side panel there meets its continuation on the belly piece
    # (BA's navy reaches the measured edge; Iberia's red stops 6-12 px short of it)
    edge_raw = np.where(s >= 0, E[..., 1] - F_CROWN, F_CROWN - E[..., 0]) - np.where((sheet == 2) & (col >= 300), 22, 48)
    inA = ok & (Rr <= edge_raw)
    # where band A ends on the aircraft (NVAN arc), per station and side, for the belly band below it
    key = np.where(ok, np.round(np.nan_to_num(zs) / 0.02).astype(int) * 2 + (s >= 0), 0)
    arcA_bin = np.zeros(key.max() + 1)
    np.maximum.at(arcA_bin, key[inA], np.abs(s[inA]))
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
    vA_arc = F_CROWN + np.sign(s) * off
    vA = F_CROWN + np.sign(s) * Rr
    # the fin root splits the crown strip off on the tail cone: a height that lands in that cut takes the arc mapping
    mi_ = np.clip((vA / 8).astype(int), 0, 1023)
    onA_ = Am[sheet, mi_, col]
    vA = np.where(onA_ | ~inA_arc, vA, vA_arc)
    # Fenix cuts the wing-root fairing (and the gear pieces on the tail cone) out of the side panels: a height that
    # lands in a cut-out or off the panel keeps the mapping round the section, as on the fairing itself
    HOLE = np.load('fenix_holes.npy')
    side_ = (np.abs(s) > 2.5) | ((zs < 6.5) & (np.abs(s) > 0.6))     # the nose wedges sit close to the crown
    hole = ok & HOLE[sheet, np.clip((vA / 8).astype(int), 0, 1023), col] & side_
    # the tail cone's panels have no cut-outs, and their edges are measured at full size: there the hole mask (dilated,
    # and made at 1k) only overlaps the panels' last rows and the background past them. A height on the panel keeps
    # its by-height mapping, and one past its edge belongs to the belly piece
    hole &= ~((sheet == 2) & (col >= 300))
    vA = np.where(hole, vA_arc, vA)
    inA = np.where(hole, inA_arc, inA)
    # the navy nose side pieces under the cheatline (aircraft names, logos): a height that lands on one is side panel
    lt, lb = nose_lobes()
    vH = F_CROWN + np.sign(s) * Rr
    rH = vH / 8
    nl = ok & (sheet == 0) & (col >= 150) & (col < 300)
    on_lobe = nl & np.where(s < 0, (rH >= lt[col] + 2) & (rH <= 178), (rH >= 609) & (rH <= lb[col] - 2))
    vA = np.where(on_lobe, vH, vA)
    inA = inA | on_lobe
    # under the nose, a height past the side pieces' lower edge is no fairing cut-out: mapped round the section it reads
    # paint from higher up the piece (Air France's swoop broke into a shelf there), and dropped, the gap filled from
    # one texel well forward (a white tongue). Below the side piece is the belly piece: it maps there
    v4_ = np.nan_to_num(vA) / 2
    hole_low = (hole & (sheet == 0) & (col < 300) & np.where(s < 0, rH <= 180, rH >= 607)
                & np.where(s < 0, (v4_ > 200) & (v4_ < 760), (v4_ > 2400) & (v4_ < 2950)))   # ...back onto the side piece
    print('nose texels past the side pieces (to the belly piece)', int((hole_low & ok).sum()))
    inA = inA & ~hole_low
    arcA_bin = np.zeros(key.max() + 1)
    np.maximum.at(arcA_bin, key[inA], np.abs(s[inA]))
    # belly band: same density, keel on its centre row, port below it
    # the belly band's half-width: about 1.5 m of arc along the barrel, tapering to a point at the tail cone tip
    hw = np.full(zs.shape, 820.0)
    tip = (sheet == 2) & (u > 4000)
    # on the last sheet the belly piece starts narrowing at u 1600, well before the tip: measured half-widths of the
    # piece, less the barrel's 66 px margin (an 820 px band from an 886 px piece), so its edge never reads background
    on3 = sheet == 2
    # (from u 4000 measured at full size: the piece tapers evenly to its point at u 8000); towards the cone the
    # margin shrinks so the paint at the piece's edge (where a cheatline crosses onto it) still meets the side panel
    # The table is the piece's edge as BA paints it. Iberia, painting the piece to its edge in red, stops short of that:
    # by up to 9 px on the starboard (upper) edge and 12-26 px on the port (lower) one, so each side takes the tighter
    # edge, held at the last measured shortfall aft of the red (u 5760). Never closer than 8 px to it.
    def hw_of(uu):
        h = np.full(zs.shape, 820.0)
        short = np.where(s >= 0, np.interp(uu, HW_U8, HW_SHORT_PORT), np.interp(uu, HW_U8, HW_SHORT_STBD))
        h[on3] = np.minimum(h[on3], np.interp(uu[on3], [0, 1600, 2560, 3456, 4000, 4400, 4800, 5200, 5600, 6000, 6400, 6800, 7200, 7600, 8000],
                                              [886, 884, 848, 773, 719, 680, 640, 600, 557, 508, 454, 394, 326, 246, 0])
                            - short[on3] - np.interp(uu[on3], [3456, 4400], [66, 8]))
        # on the first sheet the belly piece narrows towards its front end (measured on BA's, which paints it to its
        # edge): 40 px inside that edge, per side (port is below the keel row)
        on1 = sheet == 0
        if on1.any():
            ee = np.where(s >= 0, np.interp(uu, B1_U8, B1_PORT), np.interp(uu, B1_U8, B1_STBD))
            h[on1] = np.minimum(h[on1], ee[on1] - 40)
        return np.maximum(h, 0)
    # On the tail cone the belly piece is a view from below: its offset from the keel row is 720 px per metre of
    # lateral distance, and its stations run 0.40 m aft of the side panels' (fitted to both edges of BA's red U, the
    # cheatline closing under the cone, to 25 px rms; it also puts the piece's edge where the side panels end). Mapped
    # by arc instead, the U's arms sat up to 8 cm above the cheatline on the side panels: a step under the tail cone.
    wcone = np.where(on3, np.clip((np.nan_to_num(zs) - 29.5) / 1.0, 0, 1), 0)
    u_b = u + ((zs + BELLY_SHIFT - F_Z0[2]) * F_KU - u) * wcone
    # the belly piece is one long strip spaced like the barrel: the nose side pieces' 0.62 m offset is not in it
    # (Air France's tricolour edge, crossing from the side pieces onto the belly piece, steps 0.7 m with it)
    u_b = u_b - np.where(sheet == 0, np.interp(np.nan_to_num(zs), F_NOSE_OFF[0], F_NOSE_OFF[1]) * (1 + BELLY_NOSE_EXTRA) * F_KU, 0)
    hw = hw_of(u_b)
    arcA = np.where(arcA_bin[key] > 0, arcA_bin[key], np.minimum(a_side / k, H))
    d = np.clip((H - np.abs(s)) / np.maximum(H - arcA, 1e-3), 0, 1)
    ax = np.abs(pos[..., 0])
    lin = BELLY_K * ax
    # where BA's U runs (u 5420-6140) its two edges go exactly onto NVAN's level lines at the side stripe's heights
    U = belly_u_edges()
    cal = (~inA) & (wcone > 0) & (u_b >= U[0, 0]) & (u_b <= U[-1, 0])
    if cal.any():
        zz_ = pos[..., 2][cal]
        xi, xo = level_halfwidth(pos, zz_, BELLY_LEVELS[0]), level_halfwidth(pos, zz_, BELLY_LEVELS[1])
        ui, uo = np.interp(u_b[cal], U[:, 0], U[:, 1]), np.interp(u_b[cal], U[:, 0], U[:, 2])
        good = (xi > 0.02) & (xo > xi + 0.01)
        a_ = ax[cal]
        pw = np.where(a_ <= xi, ui * a_ / np.maximum(xi, 1e-3),
                      np.where(a_ <= xo, ui + (uo - ui) * (a_ - xi) / np.maximum(xo - xi, 1e-3), uo + BELLY_K * (a_ - xo)))
        ramp = np.clip(np.minimum(u_b[cal] - U[0, 0], U[-1, 0] - u_b[cal]) / 60.0, 0, 1)
        lc = lin[cal]; lc[good] += (pw[good] - lc[good]) * ramp[good]; lin[cal] = lc
    off_b = d * hw + (np.minimum(lin, hw) - d * hw) * wcone
    vB = F_KEEL + np.sign(s) * off_b
    u = np.where(inA, u, u_b)
    col = np.clip((u / 8).astype(int), 0, 1023); col[~ok] = 0
    tip = (sheet == 2) & (u > 4000)
    v = np.where(inA, vA, vB)
    # valid only where the texel lands on the right island
    mi = np.clip((v / 8).astype(int), 0, 1023)
    Bm = np.stack([masks[f'B{i}'] for i in range(3)])
    onA = Am[sheet, mi, col]; onB = Bm[sheet, mi, col]
    valid = ok & np.where(inA, onA | on_lobe, onB) & ~np.isnan(v)
    # a side texel still in a cut-out (the fairing under the wing root) takes the paint of the nearest skin instead
    valid &= ~(inA & HOLE[sheet, mi, col] & side_)
    valid &= ~(~inA & HOLE[sheet, mi, col])          # the belly band's edge against loose pieces below it
    # nose (cockpit windows, radome) and tail cone tip are cut into loose pieces: only the crown strip maps directly,
    # the rest takes the paint of the nearest mapped skin
    nose = ok & (zs < NOSE_CUT)
    # ...and the belly piece, which runs on to its point at about 1.6 m (8k u 900): a livery's paint there (Air France's
    # navy belly and its tricolour edge rising from a point under the nose) maps directly
    # Below the cheatline the nose's pieces run on further forward: the belly piece to its point, the side pieces under
    # the cheatline to about 2 m. Where a texel lands well inside one of them it maps directly, so a livery's design
    # there (Air France's navy belly, its tricolour edge rising from a point under the nose) is kept. BA paints exactly
    # these pieces solid navy and leaves the rest white: its paint is their mask (eroded, so edges never read outside).
    BA1 = np.asarray(np.load('fenix/A320_FUSE_1_ALBD.4096.npy', mmap_mode='r')[:, :1200, :3]).astype(int)
    LOWP = (np.abs(BA1 - np.array([21, 26, 41])).max(2) < 30)
    lab0, n0 = ndi.label(LOWP)
    big0 = np.zeros(n0 + 1, bool); big0[1:] = ndi.sum(LOWP, lab0, range(1, n0 + 1)) > 200000
    # (BA's names and crests on them are not navy: holes in the paint, not in the pieces)
    LOWP = ndi.binary_fill_holes(big0[lab0]) | (LOWP & ~big0[lab0])
    LOWP0 = ndi.binary_dilation(ndi.binary_fill_holes(big0[lab0]), iterations=2)     # the pieces to their edge
    LOWP = ndi.binary_erosion(LOWP, iterations=8)
    lab_, n_ = ndi.label(LOWP)                  # the big pieces only, not the loose navy bits beside them
    big = np.zeros(n_ + 1, bool); big[1:] = ndi.sum(LOWP, lab_, range(1, n_ + 1)) > 200000
    LOWP = big[lab_]
    print('low nose pieces', [(sl[0].start, sl[0].stop, sl[1].start, sl[1].stop) for i_, sl in enumerate(ndi.find_objects(lab_), 1) if big[i_]])
    uu4, vv4 = np.clip(np.nan_to_num(u) / 2, 0, 1199).astype(int), np.clip(np.nan_to_num(v) / 2, 0, 4095).astype(int)
    in_low = (sheet == 0) & LOWP[vv4, uu4] & (u < 2398)
    # a side texel below the cheatline that lands past the side piece's lower edge (Fenix's nose side pieces end short
    # of the belly piece; starboard, the paint there runs on into the margin) has no paint of its own: the nearest skin
    off_piece = inA & (sheet == 0) & (u < 2398) & np.where(s >= 0, v >= 608 * 8 + 16, v <= 180 * 8 - 16) & ~LOWP0[vv4, uu4]
    print('side texels past the nose side pieces', int((off_piece & valid & ok).sum()))
    valid &= ~off_piece
    low_direct = in_low & valid & (zs >= NOSE_BELLY_CUT) & ~HOLE[sheet, mi, col]
    # the band just above their top edge too, from 3.35 m: titles there (Air France's 'AIRFRANCE KLM GROUP') begin
    # forward of NOSE_CUT, and forward of the band's own start the nose carries on its paint
    band = inA & (sheet == 0) & np.where(s >= 0, (v >= 577 * 8) & (v < 608 * 8 + 16), (v <= 211 * 8) & (v > 180 * 8 - 16))
    band_direct = band & valid & (zs >= BAND_CUT) & ~HOLE[sheet, mi, col] & ~low_direct
    low_direct = low_direct | band_direct
    nose &= ~low_direct
    # ...except Fenix's navy side pieces under the cheatline, which run on to 2.8 m (source) with their top edge level
    # (1k rows 180 and 607): the aircraft's name and the small logos there map directly, as on the barrel
    lobe = (ok & inA & valid & (sheet == 0) & (col >= 160) & ~HOLE[sheet, mi, col]
            & np.where(s >= 0, v >= 608 * 8 + 16, v <= 180 * 8 - 16))
    nose &= ~lobe
    # near the nose the windscreen pieces cut the upper lobes short: the upper half there is never belly
    nose |= ok & ~inA & (zs < 6.5) & (np.abs(s) < H - 1.6)   # the belly band is ~1.5 m of arc each side of the keel
    valid &= ~(tip & ~inA & (hw < 120))
    valid &= ~(tip & ~inA & (np.minimum(cnt_po, cnt_st) < 0.5 * np.maximum(cnt_po, cnt_st)))   # a lobe cut short by packed parts   # past the belly band's point: take the neighbouring skin
    # the belly band's ends are pieces too
    pass
    valid &= (u > 4) & (u < SRC - 4) & (v > 4) & (v < SRC - 4)
    valid_pre = valid.copy()
    valid &= ~nose
    np.savez('diag_fuse.npz', valid=valid, inA=inA, hw=hw, u=u, v=v, sheet=sheet, hole=hole, Rr=Rr, edge_raw=edge_raw, onA_=onA_, inA_arc=inA_arc, col=col)
    out = np.full((res, res, 3), np.nan, np.float32)
    out[..., 0] = np.where(valid, sheet, -1)
    out[..., 1] = u / SRC; out[..., 2] = v / SRC
    out_raw = out.copy(); out_raw[..., 0] = np.where(valid_pre, sheet, -1)   # direct mapping, nose included
    # the nose (windscreen, radome) is cut into loose pieces: carry the skin straight forward, at the same fraction
    # of the way round. Below the cockpit windows it comes from NOSE_CUT (forward of the name under them); where
    # NOSE_CUT runs through the window pieces, from NOSE_CUT2 behind them (forward of the door)
    srcs = [np.load(f'fenix/{n}.4096.npy', mmap_mode='r') for n in FENIX_SHEETS[:3]]
    # which station the nose takes its paint from depends on the paint: NOSE_PAINT names a livery's own decoded sheets
    # (the cockpit-window pieces below are found on BA's, where they are outlined; their place is the same in every livery)
    paint = [np.load(os.path.join(NOSE_PAINT, f'{n}.4096.npy'), mmap_mode='r') for n in FENIX_SHEETS[:3]] if NOSE_PAINT else srcs
    # the livery's plain paint colours: the commonest colours of its barrel sheet
    q = (np.asarray(paint[1][::16, ::16, :3]).reshape(-1, 3) // 16).astype(int)
    keys, cnt = np.unique(q[:, 0] * 256 + q[:, 1] * 16 + q[:, 2], return_counts=True)
    top = keys[np.argsort(-cnt)][:6]; top = top[cnt[np.argsort(-cnt)][:6] > 0.02 * len(q)]
    PAL0 = np.stack([(top // 256) * 16 + 8, (top // 16 % 16) * 16 + 8, (top % 16) * 16 + 8], 1).astype(float)
    PAL = []
    for c_ in PAL0:          # shades of one paint (white in shadow) are one colour
        if not PAL or np.abs(np.array(PAL) - c_).max(1).min() > 48: PAL.append(c_)
    PAL = np.array(PAL)
    print('paint palette', PAL.astype(int).tolist())
    # the cockpit side-window pieces on the first sheet: black outlines (filled in) near the nose
    s1 = np.asarray(srcs[0][::4, ::4, :3])
    blk1 = (s1.max(2) < 34) & (s1[..., 2] - s1[..., 0] < 12)
    blk1[:, 320:] = False
    lab, nl = ndi.label(blk1)
    WIN = np.zeros_like(blk1)
    for i_, sl in enumerate(ndi.find_objects(lab), 1):
        hgt, wid = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        if hgt * wid < 300: continue
        piece = ndi.binary_fill_holes(lab[sl] == i_)
        if piece.sum() > 2 * (lab[sl] == i_).sum():      # an outline round something: a window piece
            WIN[sl] |= piece
    WIN = ndi.binary_dilation(WIN, iterations=3)
    print('window pieces', ndi.label(WIN)[1], WIN.sum())
    def plain(idx):
        # source colour of map entries idx is plain livery paint: white, navy or red, not a window piece
        e = out_raw.reshape(-1, 3)[idx]
        res_ = np.zeros(len(idx), bool)
        for k in range(3):
            w = e[:, 0] == k
            if not w.any(): continue
            px = np.asarray(paint[k][np.clip((e[w, 2] * 4096).astype(int), 0, 4095), np.clip((e[w, 1] * 4096).astype(int), 0, 4095)])[:, :3].astype(float)
            whiteish = (px.min(1) > 150) & (px.max(1) - px.min(1) < 30)
            navy = np.abs(px[:, None, :] - PAL[None]).max(2).min(1) < 24
            red = (px[:, 0] > 120) & (px[:, 1] < 70) & (px[:, 2] < 70)
            inwin = WIN[np.clip((e[w, 2] * 1024).astype(int), 0, 1023), np.clip((e[w, 1] * 1024).astype(int), 0, 1023)] if k == 0 else False
            res_[w] = (whiteish | navy | red) & ~inwin
        return res_
    def station(zc, want, side):
        # the mapped skin at station zc on this side, matched by height: level lines carry straight on
        # forward of NOSE_CUT, the skin's own mapping (window pieces there score as lettering and are passed over)
        src_ = out if zc >= NOSE_CUT else out_raw
        sel = ok & (src_[..., 0] >= 0) & (np.abs(zs - zc) < 0.03) & ((s >= 0) if side > 0 else (s < 0))
        sel &= (~nose & valid) if zc >= NOSE_CUT else valid_pre
        fs_all = yw[sel]
        order = np.argsort(fs_all); fs = fs_all[order]
        j = np.clip(np.searchsorted(fs, want), 1, len(fs) - 1); jj = j - 1
        ids = np.nonzero(sel.ravel())[0][order]
        ea, eb = src_.reshape(-1, 3)[ids[jj]], src_.reshape(-1, 3)[ids[j]]
        t = np.clip((want - fs[jj]) / np.maximum(fs[j] - fs[jj], 1e-6), 0, 1)[:, None]
        e = np.where(t < 0.5, ea, eb).copy()
        close = (ea[:, 0] == eb[:, 0]) & (np.abs(ea[:, 1:] - eb[:, 1:]).max(1) < 64 / 8192)
        e[close, 1:] = (ea[:, 1:] * (1 - t) + eb[:, 1:] * t)[close]
        near_ = np.minimum(np.abs(fs[jj] - want), np.abs(fs[j] - want)) < 0.05
        return e, np.where(t[:, 0] < 0.5, ids[jj], ids[j]), near_
    # Fenix paints its cockpit side-window pieces into the skin just aft of NOSE_CUT: black there is not paint
    near = ok & ~nose & (out[..., 0] >= 0) & (zs < NOSE_CUT2) & (np.abs(s) > 0.3 * H)
    ni = np.nonzero(near.ravel())[0]
    if len(ni):
        e = out.reshape(-1, 3)[ni]; blk = np.zeros(len(ni), bool)
        w = e[:, 0] == 0
        if w.any():
            blk[w] = WIN[np.clip((e[w, 2] * 1024).astype(int), 0, 1023), np.clip((e[w, 1] * 1024).astype(int), 0, 1023)]
        for kk_ in range(3):
            w = e[:, 0] == kk_
            if not w.any(): continue
            px = np.asarray(srcs[kk_][np.clip((e[w, 2] * 4096).astype(int), 0, 4095), np.clip((e[w, 1] * 4096).astype(int), 0, 4095)])[:, :3]
            blk[w] |= (px.max(1) < 34) & (px[:, 2] - px[:, 0] < 12)
        drop = ni[blk]
        if len(drop):
            out.reshape(-1, 3)[drop, 0] = -1
            from scipy.ndimage import binary_dilation
            dm = np.zeros(zs.size, bool); dm[drop] = True
            dm = binary_dilation(dm.reshape(zs.shape), iterations=3) & ok & (zs < NOSE_CUT2) & (np.abs(s) > 0.3 * H)
            out[dm, 0] = -1
            nose = nose | dm
    if nose.any():
        want = yw[nose]
        nside = np.where(s[nose] >= 0, 1, -1)
        def colours(idx):
            e = out_raw.reshape(-1, 3)[idx]; c = np.zeros((len(idx), 3))
            for k in range(3):
                w = e[:, 0] == k
                if w.any():
                    c[w] = np.asarray(paint[k][np.clip((e[w, 2] * 4096).astype(int), 0, 4095), np.clip((e[w, 1] * 4096).astype(int), 0, 4095)])[:, :3]
            return c
        def busy(idx, order_key):
            # lettering: runs of white (or any other colour) with navy on both sides, along the arc
            # (any livery: each texel takes its nearest plain paint colour; a short run of one colour between two
            # of another is a stroke of lettering, a long one a stripe)
            c = colours(idx)[np.argsort(order_key)]
            dd = np.abs(c[:, None, :] - PAL[None]).max(2)
            cls = np.where(dd.min(1) < 60, dd.argmin(1), -1)
            runs = np.split(cls, np.nonzero(np.diff(cls))[0] + 1)
            text = sum(1 for i in range(1, len(runs) - 1) if len(runs[i]) < 0.25 * len(cls) and runs[i - 1][0] == runs[i + 1][0] != runs[i][0])
            return text
        res_e = np.zeros((len(want), 3), np.float32); res_e[:, 0] = -1
        nidx = np.nonzero(nose.ravel())[0]
        zs_n = zs.ravel()[nidx]
        for side in (+1, -1):
            sw = nside == side
            if not sw.any(): continue
            # below the cheatline the nose takes the paint of the nearest skin mapped directly from the pieces under
            # it (forward of them, their front edge at the same height; between them, the piece above or below)
            ld = ok & low_direct & ~nose & valid & (out[..., 0] >= 0) & (zs < NOSE_CUT) & ((s >= 0) if side > 0 else (s < 0))
            lowc = np.zeros(sw.sum(), bool)
            if ld.sum() > 50:
                lid = np.nonzero(ld.ravel())[0]
                top = yw.ravel()[lid].max()
                lowc = (zs_n[sw] < NOSE_CUT + 0.05) & (want[sw] <= top + 0.02)
                # Up to the side pieces' top edge: the nearest of them with height weighted tenfold (the same height
                # first, so level lines carry straight forward; between two pieces, the nearer above or below at the
                # same station). Above it, only the band there, at the same height (weighted a hundredfold): the
                # cheatline at the pieces' top edge stays level all the way to the radome.
                isb = band_direct.ravel()[lid]
                edge_h = yw.ravel()[lid][~isb].max() if (~isb).any() else -9
                qp = pos.reshape(-1, 3)[nidx[sw][lowc]]
                above = want[sw][lowc] > edge_h
                lowc_e = np.zeros((lowc.sum(), 3), np.float32); dq = np.zeros(lowc.sum())
                for grp, W_, q_ in (((~isb), 10.0, ~above), (isb, 100.0, above)):
                    if not q_.any(): continue
                    if not grp.any(): grp = np.ones_like(grp)
                    Wt = np.array([1.0, W_, 1.0])
                    tree = cKDTree(pos.reshape(-1, 3)[lid[grp]] * Wt)
                    dq[q_], jq = tree.query(qp[q_] * Wt)
                    lowc_e[q_] = out.reshape(-1, 3)[lid[grp][jq]]
                print('  side %+d: %d nose texels from the pieces under the cheatline (up to %.2f m, farthest %.2f m)' % (side, lowc.sum(), top, dq.max() if len(dq) else 0))
            up = ~lowc
            cands = []
            for zc in NOSE_STATIONS:
                e, idx, near_ = station(zc, want[sw], side)
                ok_ = near_ & plain(idx)
                score = busy(idx[up], want[sw][up]) if up.any() else 0
                if os.environ.get('NOSE_DEBUG') and up.any():
                    c_ = colours(idx[up])[np.argsort(want[sw][up])]
                    dd_ = np.abs(c_[:, None, :] - PAL[None]).max(2); cl_ = np.where(dd_.min(1) < 60, dd_.argmin(1), -1)
                    r_ = np.split(np.arange(len(cl_)), np.nonzero(np.diff(cl_))[0] + 1)
                    hs = np.sort(want[sw][up])
                    print('    st %.1f runs' % zc, [(int(cl_[q[0]]), round(float(hs[q[0]]), 2), len(q)) for q in r_][:40])
                cands.append((score, zc, e, ok_))
            # the most forward station that is about as plain as the plainest: the nose matches the skin it meets
            best = min(c[0] for c in cands)
            print('  side %+d station scores' % side, [(c[1], c[0]) for c in cands])
            cands.sort(key=lambda t: (t[0] > best + 1, t[1]))   # one stray run: a window scrap the fallback covers
            e_side = cands[0][2].copy(); done = cands[0][3].copy()
            for score, zc, e, ok_ in cands[1:]:
                g = ok_ & ~done; e_side[g] = e[g]; done |= g
            if lowc.any(): e_side[lowc] = lowc_e
            res_e[sw] = e_side
            print('nose side %+d from station %.1f (changes %d)' % (side, cands[0][1], cands[0][0]))
        out.reshape(-1, 3)[np.nonzero(nose.ravel())[0]] = res_e
    print('fuselage valid %.3f of covered' % ((out[..., 0] >= 0).sum() / ok.sum()))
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
        dist, (iy, ix) = ndi.distance_transform_edt(~valid, return_indices=True)
        if need.any():
            out[need] = out[iy[need], ix[need]]
        # below it (the belly strip) only a margin round the mapped paint: the mesh's edge triangles (the belly
        # fairing's run to the sheet's last rows) sample texels the map's raster only half covers
        edge = ~region & ~valid & (dist <= 8)
        out[edge] = out[iy[edge], ix[edge]]
    return out

if __name__ == '__main__':
    res = int(sys.argv[1])
    np.save(f'map_fenix_a320_fuselage_{res}{os.environ.get("MAP_SUFFIX", "")}.npy', fuselage(res))
