"""Colour black line-art pin-ups (CC0, from Openclipart) as nose art painted on a black aircraft.

ink: the black of the drawing. The figure's envelope is the ink closed by a disk and hole-filled;
inside it, paper becomes skin, thick ink (hair, costume) is recoloured by rules, thin ink stays as
dark lines. Seeds flood-fill enclosed paper regions with other colours. Cel shading puts a shadow
crescent on the lower right of each colour region and a highlight on solid colours, and a thin
cream outline round the whole figure parts it from the black paint, as nose artists did.
"""
import numpy as np
from PIL import Image
from scipy import ndimage as nd

LINE = np.array([34, 20, 16], float)
HALO = np.array([238, 228, 205], float)


def disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]
    return x * x + y * y <= r * r


def shift(m, dx, dy):
    o = np.zeros_like(m)
    H, W = m.shape
    xs, xd = (slice(dx, W), slice(0, W - dx)) if dx >= 0 else (slice(0, W + dx), slice(-dx, W))
    ys, yd = (slice(dy, H), slice(0, H - dy)) if dy >= 0 else (slice(0, H + dy), slice(-dy, H))
    o[yd, xd] = m[ys, xs]
    return o


def colorize(png, skin=(244, 201, 166), skin_shade=(214, 150, 122), close=25, solids=(), seeds=(), flip=False,
             halo=5, k=None, min_area=0, solid_r=None):
    a = np.array(Image.open(png).convert('RGBA'))
    if flip:
        a = a[:, ::-1]
    H, W = a.shape[:2]
    k = k or max(4, H // 110)
    ink = a[..., 3] > 110
    env = nd.binary_fill_holes(nd.binary_closing(np.pad(ink, close + 2), disk(close)))[close + 2:-close - 2, close + 2:-close - 2]
    env |= ink
    paper = env & ~ink
    solid = nd.binary_opening(ink, disk(solid_r or max(3, H // 220)))
    col = np.zeros((H, W, 3), float)
    col[...] = LINE
    regions = []                      # (mask, base, shade, highlight?)
    # paper: skin, unless a seed claims its component
    lab, n = nd.label(paper)
    claimed = np.zeros(H * W, bool).reshape(H, W)
    for (sx, sy, c, cs) in seeds:
        if flip:
            sx = W - 1 - sx
        l = lab[sy, sx]
        if l:
            m = lab == l
            claimed |= m
            if c is None:
                env &= ~m          # a gap between limbs: background shows
            else:
                regions.append((m, c, cs, False))
    if min_area:
        # slivers the closing added outside open outlines: background, not skin
        sizes = nd.sum(np.ones_like(lab), lab, index=np.arange(n + 1))
        small = (sizes < min_area)[lab] & (lab > 0) & ~claimed
        env &= ~small
    regions.insert(0, (paper & ~claimed & env, skin, skin_shade, False))
    # thick ink: recoloured by the first rule whose box holds the pixel
    left = solid.copy()
    for (x0, y0, x1, y1, c, cs) in solids:
        if flip:
            x0, x1 = W - x1, W - x0
        box = np.zeros_like(solid)
        box[y0:y1, x0:x1] = True
        m = left & box
        left &= ~m
        regions.append((m, c, cs, True))
    for m, c, cs, hi in regions:
        if not m.any():
            continue
        c, cs = np.array(c, float), np.array(cs, float)
        sh = m & ~shift(m, k, k)              # lower-right rim, away from the light
        sh = nd.gaussian_filter(sh.astype(float), k * 0.35) * m
        t = np.clip(sh * 1.6, 0, 1)[..., None]
        val = c * (1 - t) + cs * t
        if hi:
            h = m & ~shift(m, -k // 2, -k // 2)
            h = nd.gaussian_filter(h.astype(float), k * 0.3) * m
            hc = np.minimum(255, c * 1.45 + 40)
            th = np.clip(h * 0.9, 0, 0.4)[..., None]
            val = val * (1 - th) + hc * th
        col[m] = val[m]
    fig = env | ink
    ring = nd.binary_dilation(fig, disk(halo)) & ~fig
    col[ring] = HALO
    alpha = (fig | ring).astype(float)
    # soft edges: supersampled shapes are binary, smooth a little
    alpha = np.clip(nd.gaussian_filter(alpha, 0.8) * 1.15, 0, 1)
    out = np.dstack([col, alpha * 255]).clip(0, 255).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def on_black(img, bg=(24, 25, 28)):
    b = Image.new('RGBA', img.size, bg + (255,))
    b.alpha_composite(img)
    return b.convert('RGB')
