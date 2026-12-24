# Software render of the NVAN A320 with livery sheets, to check conversions by eye.
import sys, numpy as np, gltf_load
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
MSFS = 'F:/Program Files/Microsoft Flight Simulator/2024/Community/nvan-aircraft-a320ceo/SimObjects/Airplanes/nvan-a320ceo/'

def look_at(eye, target, up=(0, 1, 0)):
    f = np.array(target, float) - eye; f /= np.linalg.norm(f)
    r = np.cross(f, up); r /= np.linalg.norm(r)
    u = np.cross(r, f)
    return np.stack([r, u, -f])

def render(textures, eye, target, W=1400, H=800, fov=24, engines='cfm', out='render.png'):
    parts = gltf_load.load(MSFS + 'common/model/x0_nvan_a320_airframe.gltf')
    eng = gltf_load.load(MSFS + f'attachments/nvan/engines_{engines}/model/x0_nvan_a320_engines_{engines}.gltf')
    parts += eng
    tex = {k: np.asarray(Image.open(v).convert('RGB').resize((2048, 2048))).astype(np.float32) for k, v in textures.items()}
    eye = np.array(eye, float); R = look_at(eye, target)
    fpx = 0.5 * W / np.tan(np.radians(fov) / 2)
    zbuf = np.full((H, W), np.inf); img = np.zeros((H, W, 3), np.float32) + 235
    light = np.array([0.4, 0.8, 0.5]); light /= np.linalg.norm(light)
    for mat, name, P, N, UV, tri in parts:
        if mat is None or 'glass' in (mat or '') or 'LIGHTS' in (mat or '') or 'cabin' in (mat or '') or 'flightdeck' in (mat or ''):
            continue
        C = (P - eye) @ R.T
        zc = -C[:, 2]
        sx = W / 2 + fpx * C[:, 0] / np.maximum(zc, 1e-3); sy = H / 2 - fpx * C[:, 1] / np.maximum(zc, 1e-3)
        t = tex.get(mat)
        Nn = N / (np.linalg.norm(N, axis=1, keepdims=True) + 1e-9)
        shade = 0.55 + 0.45 * np.clip(Nn @ light, 0, 1)
        for a, b, c in tri:
            if zc[a] < 0.5 or zc[b] < 0.5 or zc[c] < 0.5: continue
            xs = np.array([sx[a], sx[b], sx[c]]); ys = np.array([sy[a], sy[b], sy[c]])
            x0, x1 = int(max(0, np.floor(xs.min()))), int(min(W - 1, np.ceil(xs.max())))
            y0, y1 = int(max(0, np.floor(ys.min()))), int(min(H - 1, np.ceil(ys.max())))
            if x1 < x0 or y1 < y0: continue
            d = (ys[1] - ys[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (ys[0] - ys[2])
            if abs(d) < 1e-9: continue
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            l0 = ((ys[1] - ys[2]) * (gx - xs[2]) + (xs[2] - xs[1]) * (gy - ys[2])) / d
            l1 = ((ys[2] - ys[0]) * (gx - xs[2]) + (xs[0] - xs[2]) * (gy - ys[2])) / d
            l2 = 1 - l0 - l1
            m = (l0 >= 0) & (l1 >= 0) & (l2 >= 0)
            if not m.any(): continue
            iz = l0 / zc[a] + l1 / zc[b] + l2 / zc[c]
            z = 1 / iz
            px = (gx - 0.5).astype(int); py = (gy - 0.5).astype(int)
            m &= z < zbuf[py, px]
            if not m.any(): continue
            px, py, z = px[m], py[m], z[m]
            w0 = l0[m] / zc[a] * z; w1 = l1[m] / zc[b] * z; w2 = l2[m] / zc[c] * z
            sh = w0 * shade[a] + w1 * shade[b] + w2 * shade[c]
            if t is not None:
                uu = w0 * UV[a, 0] + w1 * UV[b, 0] + w2 * UV[c, 0]; vv = w0 * UV[a, 1] + w1 * UV[b, 1] + w2 * UV[c, 1]
                tx = np.clip((uu * 2048).astype(int), 0, 2047); ty = np.clip((vv * 2048).astype(int), 0, 2047)
                col = t[ty, tx]
            else:
                col = np.full((len(px), 3), 150.0)
            zbuf[py, px] = z
            img[py, px] = col * sh[:, None]
    Image.fromarray(img.clip(0, 255).astype(np.uint8)).save(out)

if __name__ == '__main__':
    import json
    cfg = json.loads(sys.argv[1])
    render(**cfg)
