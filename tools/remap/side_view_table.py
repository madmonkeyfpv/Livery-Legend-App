# The side view's wrap: for each point of the preview (every 5 cm along the aircraft, every 2.5 cm up)
# where NVAN's fuselage sheet shows there, seen from the left and from the right. Made from
# side_raster.py's side_left.npz / side_right.npz; only sheet positions are stored, no geometry.
#   python side_view_table.py <dir with side_*.npz> ../../app/remap/nvan-a320/side-view.png
# PNG, 752 x 350: rows 0-174 the left side, 175-349 the right; row j is (4.2 - 0.025 j) m above the
# keel line, column i is 0.05 i m aft of the nose tip. R = x >> 4, G = (x & 15) << 4 | y >> 8,
# B = y & 255, with x, y the sheet position in 4096 px; alpha 0 off the aircraft.
import sys, numpy as np
from PIL import Image
from scipy import ndimage as ndi

src, out = sys.argv[1], sys.argv[2]
KEEL = -1.48                       # the model's keel line, the preview's z = 0
NI, NJ, DX, DZ, ZTOP = 752, 175, 0.05, 0.025, 4.2
rows = []
for side in ('left', 'right'):
    z = np.load(f'{src}/side_{side}.npz'); U, V, D = z['U'], z['V'], z['D']
    # through the window and door openings the raster sees the far wall from inside: not this side
    ok = np.isfinite(U) & (D > -0.2)
    # the cabin window and door plugs all read one small patch of the sheet: many cells on a few texels.
    # They are not the skin's paint, so they are openings here too
    key = np.where(ok, (np.nan_to_num(V) * 512).astype(int) * 512 + (np.nan_to_num(U) * 512).astype(int), 0)
    cnt = np.bincount(key[ok], minlength=512 * 512)
    plug = ok & (cnt[key] > 150)
    print(side, 'plug cells', int(plug.sum()))
    ok &= ~plug
    inside = ndi.binary_fill_holes(ok)
    # fill the openings other parts fill (windows, cockpit glass, door gaps) smoothly from the skin round them,
    # so a window's keep-clear shape on the sheet lands where the opening is
    _, (iy, ix) = ndi.distance_transform_edt(~ok, return_indices=True)
    U = U[iy, ix].copy(); V = V[iy, ix].copy()
    hole = inside & ~ok
    if hole.any():
        lab, n = ndi.label(hole)
        for sl in ndi.find_objects(lab):
            y0, y1 = max(0, sl[0].start - 2), sl[0].stop + 2; x0, x1 = max(0, sl[1].start - 2), sl[1].stop + 2
            h = hole[y0:y1, x0:x1]; u = U[y0:y1, x0:x1]; v = V[y0:y1, x0:x1]
            if abs(np.ptp(u[~h])) > 0.02 or abs(np.ptp(v[~h])) > 0.02:
                continue                                # across a seam of the sheet: keep the nearest
            for _ in range(4 * max(h.shape)):
                for a in (u, v):
                    m = (np.roll(a, 1, 0) + np.roll(a, -1, 0) + np.roll(a, 1, 1) + np.roll(a, -1, 1)) / 4
                    a[h] = m[h]
    x = np.zeros((NJ, NI), np.int32); y = np.zeros((NJ, NI), np.int32); a = np.zeros((NJ, NI), np.uint8)
    for j in range(NJ):
        h = ZTOP - j * DZ + KEEL                      # model height
        r = int(round((h + 2.0) / 0.01))
        for i in range(NI):
            c = int(round(i * DX / 0.01))
            if 0 <= r < U.shape[0] and c < U.shape[1]:
                x[j, i] = min(4095, int(U[r, c] * 4096)); y[j, i] = min(4095, int(V[r, c] * 4096))
                a[j, i] = 255 if inside[r, c] else 0
    # a little past the outline too, so the preview's own outline never reads off the aircraft
    grow = ndi.binary_dilation(a > 0, iterations=3)
    _, (jy, jx) = ndi.distance_transform_edt(a == 0, return_indices=True)
    x = np.where(grow, x[jy, jx], 0); y = np.where(grow, y[jy, jx], 0); a = np.where(grow, 255, 0).astype(np.uint8)
    rgba = np.stack([(x >> 4), ((x & 15) << 4) | (y >> 8), y & 255, a], -1).astype(np.uint8)
    rows.append(rgba)
Image.fromarray(np.concatenate(rows, 0), 'RGBA').save(out, optimize=True)
print('wrote', out)
