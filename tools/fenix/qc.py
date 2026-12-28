# Quality check: renders NVAN's A320 with a converted livery from many viewpoints (software, perspective).
#   python qc.py <livery dir> <out prefix> [view ...]
import sys, os, numpy as np, gltf_load
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
MSFS = 'F:/Program Files/Microsoft Flight Simulator/2024/Community/nvan-aircraft-a320ceo/SimObjects/Airplanes/nvan-a320ceo/'
VIEWS = {
    # eye, target, fov
    'left':        ((34, 1.0, -3), (0, 0.6, -3), 62),
    'right':       ((-34, 1.0, -3), (0, 0.6, -3), 62),
    'nose_l':      ((9, 1.6, 12.5), (0, 1.0, 9.5), 50),
    'nose_r':      ((-9, 1.6, 12.5), (0, 1.0, 9.5), 50),
    'nose_top':    ((4, 7, 15), (0, 2.2, 9.5), 45),
    'title_l':     ((12, 3, 6), (0, 1.2, 6), 50),
    'title_r':     ((-12, 3, 6), (0, 1.2, 6), 50),
    'wing_l':      ((9, 4.5, 4), (1.5, -0.6, 0.5), 50),
    'wing_r':      ((-9, 4.5, 4), (-1.5, -0.6, 0.5), 50),
    'fair_l':      ((7, -1.0, 2), (0, -0.8, 0.5), 60),
    'fair_r':      ((-7, -1.0, 2), (0, -0.8, 0.5), 60),
    'exits_l':     ((7, 1.4, 2.0), (0, 1.2, 2.0), 40),
    'exits_r':     ((-7, 1.4, 2.0), (0, 1.2, 2.0), 40),
    'tail_below':  ((0, -3.5, -31), (0, 0.6, -19), 40),
    'tail_behind': ((0, 1.0, -33), (0, 0.8, -19), 30),
    'tail_l':      ((9, 0.5, -17), (0, 0.6, -18.5), 55),
    'tail_r':      ((-9, 0.5, -17), (0, 0.6, -18.5), 55),
    'fin_l':       ((16, 4.0, -17.5), (0, 3.6, -18.0), 40),
    'fin_r':       ((-16, 4.0, -17.5), (0, 3.6, -18.0), 40),
    'tail_under':  ((0, -8, -16.5), (0, 0, -16.5), 70),
    'tail_side_low': ((9, -2.5, -14.5), (0, 0.5, -17.5), 60),
    'tail_zoom':  ((0, -4.5, -18.0), (0, 0.4, -18.0), 45),
    'cone_under': ((0, -3.4, -18.6), (0, 0.4, -18.6), 40),
    'cone_under_l': ((2.8, -2.4, -18.6), (0, 0.2, -18.6), 40),
    'tail_zoom_l': ((4.0, -2.5, -17.5), (0, 0.4, -18.2), 45),
    'crest_l': ((5.0, 1.7, 9.6), (0, 1.7, 9.6), 40),
    'crest_r': ((-5.0, 1.7, 9.6), (0, 1.7, 9.6), 40),
    'split_l':     ((16, 1.4, 1.5), (0, 1.4, 1.5), 22),
    'split_r':     ((-16, 1.4, 1.5), (0, 1.4, 1.5), 22),
    'fin_tip_l':   ((6, 9.6, -17.5), (0, 7.9, -20.0), 32),
    'fin_tip_r':   ((-6, 9.6, -17.5), (0, 7.9, -20.0), 32),
    'fin_top':     ((2.5, 14, -16.5), (0, 8.3, -20.0), 22),
    'cone_back':   ((0, 0.9, -29), (0, 0.6, -20), 14),
    'belly':       ((0, -14, -2), (0, 0, -2), 95),
    'nose_low_l':  ((7, -2.5, 15.5), (0, 0.2, 11.5), 45),
    'nose_low_r':  ((-7, -2.5, 15.5), (0, 0.2, 11.5), 45),
    'nose_under':  ((0, -6, 11), (0, 0.5, 11), 50),
    'top':         ((0, 16, -2), (0, 0, -2), 95),
}
def look_at(eye, target, up=(0, 1, 0)):
    f = np.array(target, float) - eye; f /= np.linalg.norm(f)
    if abs(f[1]) > 0.97: up = (0, 0, 1)
    r = np.cross(f, up); r /= np.linalg.norm(r)
    u = np.cross(r, f)
    return np.stack([r, u, -f])
def main():
    d, pre = sys.argv[1], sys.argv[2]
    views = sys.argv[3:] or list(VIEWS)
    parts = gltf_load.load(MSFS + 'common/model/x0_nvan_a320_airframe.gltf')
    parts += gltf_load.load(MSFS + 'attachments/nvan/engines_cfm/model/x0_nvan_a320_engines_cfm.gltf')
    names = {'a320_fuselage', 'a320_tail', 'a320_wings', 'a320_engines_cfm'}
    tex = {}
    for n in names:
        p = f'{d}/{n}.png'
        if os.path.exists(p): tex[n] = np.asarray(Image.open(p).convert('RGB'))
    W, H = 1600, 900
    light = np.array([0.4, 0.8, 0.5]); light /= np.linalg.norm(light)
    for vn in views:
        eye, target, fov = VIEWS[vn]
        eye = np.array(eye, float); R = look_at(eye, target)
        fpx = 0.5 * W / np.tan(np.radians(fov) / 2)
        zbuf = np.full((H, W), np.inf); img = np.zeros((H, W, 3), np.float32) + 235
        for mat, name, P, N, UV, tri in parts:
            glass = mat is not None and 'glass' in mat.lower()
            if mat is None or (not glass and any(k in mat for k in ('LIGHTS', 'cabin', 'flightdeck'))): continue
            C = (P - eye) @ R.T; zc = -C[:, 2]
            sx = W / 2 + fpx * C[:, 0] / np.maximum(zc, 1e-3); sy = H / 2 - fpx * C[:, 1] / np.maximum(zc, 1e-3)
            t = tex.get(mat); S = t.shape[0] if t is not None else 0
            Nn = N / (np.linalg.norm(N, axis=1, keepdims=True) + 1e-9)
            shade = 0.6 + 0.4 * np.abs(Nn @ light)
            T = np.asarray(tri)
            ok = (zc[T] > 0.3).all(1)
            xs, ys = sx[T], sy[T]
            ok &= (xs.max(1) >= 0) & (xs.min(1) < W) & (ys.max(1) >= 0) & (ys.min(1) < H)
            for k in np.nonzero(ok)[0]:
                a, b, c = T[k]
                X, Y = xs[k], ys[k]
                x0, x1 = int(max(0, np.floor(X.min()))), int(min(W - 1, np.ceil(X.max())))
                y0, y1 = int(max(0, np.floor(Y.min()))), int(min(H - 1, np.ceil(Y.max())))
                if x1 < x0 or y1 < y0: continue
                dd = (Y[1] - Y[2]) * (X[0] - X[2]) + (X[2] - X[1]) * (Y[0] - Y[2])
                if abs(dd) < 1e-9: continue
                gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
                l0 = ((Y[1] - Y[2]) * (gx - X[2]) + (X[2] - X[1]) * (gy - Y[2])) / dd
                l1 = ((Y[2] - Y[0]) * (gx - X[2]) + (X[0] - X[2]) * (gy - Y[2])) / dd
                l2 = 1 - l0 - l1
                m = (l0 >= 0) & (l1 >= 0) & (l2 >= 0)
                if not m.any(): continue
                z = 1 / (l0 / zc[a] + l1 / zc[b] + l2 / zc[c])
                px = (gx - 0.5).astype(int); py = (gy - 0.5).astype(int)
                m &= z < zbuf[py, px]
                if not m.any(): continue
                px, py, z = px[m], py[m], z[m]
                w0 = l0[m] / zc[a] * z; w1 = l1[m] / zc[b] * z; w2 = l2[m] / zc[c] * z
                sh = w0 * shade[a] + w1 * shade[b] + w2 * shade[c]
                if glass:
                    col = np.full((len(px), 3), 40.0); col[:, 2] = 52
                elif t is not None:
                    uu = w0 * UV[a, 0] + w1 * UV[b, 0] + w2 * UV[c, 0]; vv = w0 * UV[a, 1] + w1 * UV[b, 1] + w2 * UV[c, 1]
                    col = t[np.clip((vv * S).astype(int), 0, S - 1), np.clip((uu * S).astype(int), 0, S - 1)].astype(np.float32)
                else:
                    col = np.full((len(px), 3), 150.0)
                zbuf[py, px] = z
                img[py, px] = col * sh[:, None]
        Image.fromarray(img.clip(0, 255).astype(np.uint8)).save(f'{pre}_{vn}.png')
        print('wrote', vn, flush=True)
main()
