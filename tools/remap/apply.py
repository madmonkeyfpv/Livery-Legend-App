# Apply a lookup map to source textures: python reference of what the app does.
import sys, os, numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None

def load_sources(folder, names, size=4096):
    out = []
    for n in names:
        if n == '-':
            out.append(None); continue
        p = os.path.join(folder, n + '.png')
        cache = os.path.join(folder, n + f'.{size}.npy')
        if os.path.exists(cache):
            out.append(np.load(cache)); continue
        im = Image.open(p).convert('RGB').resize((size, size), Image.BOX)
        a = np.asarray(im).astype(np.float32)
        np.save(cache, a); out.append(a)
    return out

def upsample_map(m, size):
    res = m.shape[0]
    f = res / size
    ys = (np.arange(size) + 0.5) * f - 0.5
    xs = ys
    y0 = np.clip(np.floor(ys).astype(int), 0, res - 2); x0 = np.clip(np.floor(xs).astype(int), 0, res - 2)
    fy = np.clip(ys - y0, 0, 1)[:, None]; fx = np.clip(xs - x0, 0, 1)[None, :]
    Y0, X0 = np.meshgrid(y0, x0, indexing='ij')
    c00 = m[Y0, X0]; c01 = m[Y0, X0 + 1]; c10 = m[Y0 + 1, X0]; c11 = m[Y0 + 1, X0 + 1]
    same = (c00[..., 0] == c01[..., 0]) & (c00[..., 0] == c10[..., 0]) & (c00[..., 0] == c11[..., 0])
    uv = [c[..., 1:] for c in (c00, c01, c10, c11)]
    close = np.ones(same.shape, bool)
    for c in uv[1:]:
        close &= np.all(np.abs(c - uv[0]) < 24 / 4096, axis=-1)
    lerp = (uv[0] * (1 - fx[..., None]) * (1 - fy[..., None]) + uv[1] * fx[..., None] * (1 - fy[..., None])
            + uv[2] * (1 - fx[..., None]) * fy[..., None] + uv[3] * fx[..., None] * fy[..., None])
    # nearest for texels at chart borders
    ny = np.clip(np.round(ys).astype(int), 0, res - 1); nx = np.clip(np.round(xs).astype(int), 0, res - 1)
    NY, NX = np.meshgrid(ny, nx, indexing='ij')
    near = m[NY, NX]
    out = near.copy()
    ok = same & close & (c00[..., 0] >= 0)
    out[..., 1:][ok] = lerp[ok]
    return out

def sample(src, u, v):
    S = src.shape[0]
    x = u * S - 0.5; y = v * S - 0.5
    x0 = np.clip(np.floor(x).astype(int), 0, S - 2); y0 = np.clip(np.floor(y).astype(int), 0, S - 2)
    fx = np.clip(x - x0, 0, 1)[:, None]; fy = np.clip(y - y0, 0, 1)[:, None]
    return (src[y0, x0] * (1 - fx) * (1 - fy) + src[y0, x0 + 1] * fx * (1 - fy)
            + src[y0 + 1, x0] * (1 - fx) * fy + src[y0 + 1, x0 + 1] * fx * fy)

def apply(mapfile, sources, base, size=4096):
    m = np.load(mapfile)
    M = upsample_map(m, size)
    out = np.asarray(Image.open(base).convert('RGB').resize((size, size))).astype(np.float32).copy()
    sid = M[..., 0]
    for i, src in enumerate(sources):
        if src is None: continue
        sel = sid == i
        if not sel.any(): continue
        out[sel] = sample(src, M[..., 1][sel], M[..., 2][sel])
    return out.clip(0, 255).astype(np.uint8)

if __name__ == '__main__':
    mapfile, srcdir, names, base, dst = sys.argv[1], sys.argv[2], sys.argv[3].split(','), sys.argv[4], sys.argv[5]
    srcs = load_sources(srcdir, names)
    Image.fromarray(apply(mapfile, srcs, base)).save(dst)
