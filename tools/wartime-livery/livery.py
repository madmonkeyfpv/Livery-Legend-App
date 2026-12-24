"""RAF night bomber livery for the NVAN A320 paint kit: QZ717 'RJ-L' of a fictional squadron.

Bomber Command's scheme: Dark Green and Dark Earth disruptive pattern on the upper surfaces, Night
(matt black) sides and undersides with a hard demarcation, Type C1 roundels on the fuselage,
Type B on the upper wings, a red-white-blue fin flash, Dull Red squadron codes and serial, a
bomb tally under the cockpit and pin-up nose art (CC0 drawings from Openclipart, coloured here).
"""
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage as nd

Image.MAX_IMAGE_PIXELS = None
HERE = os.path.dirname(os.path.abspath(__file__))
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, '..', '..'))
BLANK = os.path.join(REPO, '.kit', 'a320-professional-paint-kit', 'blank') + '/'
ZON = os.path.join(REPO, 'app', 'kit') + '/'
ART = os.path.join(HERE, 'art') + '/'
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'out', 'RJ-L Midnight Mae') + '/'
S = 4096

NIGHT = np.array([27, 28, 32], np.float32)
GREEN = np.array([62, 72, 45], np.float32)        # Dark Green
EARTH = np.array([104, 87, 60], np.float32)       # Dark Earth
DULL_RED = np.array([142, 58, 52], np.float32)    # codes and serial
R_RED = np.array([150, 40, 38], np.float32)
R_BLUE = np.array([36, 50, 92], np.float32)
R_YEL = np.array([222, 180, 60], np.float32)
R_WHITE = np.array([226, 222, 208], np.float32)
TALLY = np.array([212, 170, 58], np.float32)


def load(name):
    return np.array(Image.open(BLANK + name + '.png').convert('RGB')).astype(np.float32)


def zones(name):
    return np.array(Image.open(ZON + name + '.zones.png')) & 3


def camo(h, w, ppm_x, ppm_y, seed, cell=0.4, sigma=2.6):
    """1 where Dark Green, 0 where Dark Earth: smooth noise cut at its middle, so the patches have
    the long, gently curving edges of the RAF pattern."""
    rng = np.random.default_rng(seed)
    gh, gw = int(h / ppm_y / cell) + 8, int(w / ppm_x / cell) + 8
    f = nd.gaussian_filter(rng.standard_normal((gh, gw)), sigma, mode='wrap')
    f = (f - f.mean()) / f.std()
    up = np.array(Image.fromarray(f.astype(np.float32)).resize((w, h), Image.BICUBIC))
    k = 1.2 * sigma * cell * max(ppm_x, ppm_y)
    return np.clip(up * k + 0.5, 0, 1)


def camo_rgb(h, w, ppm_x, ppm_y, seed):
    t = camo(h, w, ppm_x, ppm_y, seed)[..., None]
    return GREEN * t + EARTH * (1 - t)


def weather(img, mask, seed, amp=0.06):
    """Matt paint is never even: broad patches a little lighter or darker, and a fine grain."""
    rng = np.random.default_rng(seed)
    h, w = img.shape[:2]
    big = nd.gaussian_filter(rng.standard_normal((h // 32 + 2, w // 32 + 2)), 3)
    big = np.array(Image.fromarray((big / (big.std() + 1e-6)).astype(np.float32)).resize((w, h), Image.BICUBIC))
    fine = rng.normal(0, 1.6, (h, w))
    f = (1 + amp * big)[..., None]
    out = img * f + fine[..., None]
    img[mask] = np.clip(out, 0, 255)[mask]


def rgba(name):
    return Image.open(ART + name + '.png').convert('RGBA')


def trim(im):
    bb = im.getbbox()
    return im.crop(bb) if bb else im


def paste(canvas, im, x0, y0, w, h):
    """Alpha-composite RGBA image `im`, resized to w x h px, with its top-left at (x0, y0)."""
    im = im.resize((max(1, int(round(w))), max(1, int(round(h)))), Image.LANCZOS)
    a = np.array(im).astype(np.float32)
    x0, y0 = int(round(x0)), int(round(y0))
    H, W = canvas.shape[:2]
    xa, ya, xb, yb = max(0, x0), max(0, y0), min(W, x0 + a.shape[1]), min(H, y0 + a.shape[0])
    if xa >= xb or ya >= yb:
        return
    sub = a[ya - y0:yb - y0, xa - x0:xb - x0]
    al = sub[..., 3:4] / 255
    canvas[ya:yb, xa:xb] = canvas[ya:yb, xa:xb] * (1 - al) + sub[..., :3] * al


def paste_m(canvas, im, cx, cy, h_m, ppm_x, ppm_y, anchor='c'):
    """Paste `im` h_m metres tall, keeping its proportions in metres, centred at (cx, cy) px
    (anchor 'l' / 'r': cx is its left / right edge)."""
    im = trim(im)
    w_m = h_m * im.size[0] / im.size[1]
    w, h = w_m * ppm_x, h_m * ppm_y
    x0 = cx - w / 2 if anchor == 'c' else (cx if anchor == 'l' else cx - w)
    paste(canvas, im, x0, cy - h / 2, w, h)
    return x0, x0 + w


def disc(canvas, cx, cy, rings, ppm_x, ppm_y):
    """Roundel: rings = [(radius_m, colour), ...] from the outside in, anti-aliased."""
    H, W = canvas.shape[:2]
    R = rings[0][0]
    x0, x1 = int(cx - R * ppm_x) - 3, int(cx + R * ppm_x) + 4
    y0, y1 = int(cy - R * ppm_y) - 3, int(cy + R * ppm_y) + 4
    yy, xx = np.mgrid[y0:y1, x0:x1]
    d = np.hypot((xx + 0.5 - cx) / ppm_x, (yy + 0.5 - cy) / ppm_y)
    px = 1 / max(ppm_x, ppm_y)
    sub = canvas[y0:y1, x0:x1]
    for r, c in rings:
        a = np.clip((r - d) / px + 0.5, 0, 1)[..., None]
        sub[...] = sub * (1 - a) + c * a


def type_c1(r):
    return [(r, R_YEL), (r * 8 / 9, R_BLUE), (r * 4 / 9, R_WHITE), (r * 3 / 9, R_RED)]


def type_b(r):
    return [(r, R_BLUE), (r * 2 / 5, R_RED)]


# ------------------------------------------------------------------ fuselage

FUS_PPM_X = 8192 / 37.57          # px per metre along the fuselage (two strips per side)
FUS_PPM_Y = 921.6 / (np.pi * 1.97)  # rows per metre round it, crown to keel
# the fuselage's side outline (top and keel above the keel line, m), as in the preview
_TOP = np.array([[0, 1.345], [0.03, 1.5], [0.07, 1.59], [0.15, 1.736], [0.29, 1.884], [0.44, 2.0], [0.59, 2.109], [0.74, 2.198], [0.88, 2.276], [1.03, 2.345], [1.18, 2.404], [1.32, 2.472], [1.47, 2.61], [1.62, 2.757], [1.77, 2.914], [1.91, 3.051], [2.06, 3.179], [2.21, 3.277], [2.35, 3.365], [2.5, 3.434], [2.8, 3.561], [3.09, 3.669], [3.38, 3.767], [3.68, 3.855], [3.97, 3.924], [4.27, 3.983], [4.56, 4.032], [4.86, 4.071], [5.15, 4.101], [5.44, 4.12], [5.74, 4.13], [6.6, 4.14], [28, 4.14], [30, 4.1], [32, 4.04], [34, 3.96], [35, 3.9], [35.9, 3.82], [36.35, 3.76], [37, 3.67], [37.3, 3.61], [37.45, 3.55], [37.57, 3.47]])
_BOT = np.array([[0, 1.345], [0.03, 1.19], [0.07, 1.1], [0.15, 0.952], [0.29, 0.804], [0.44, 0.706], [0.59, 0.628], [0.74, 0.559], [0.88, 0.5], [1.03, 0.451], [1.18, 0.402], [1.32, 0.353], [1.62, 0.275], [1.91, 0.206], [2.21, 0.147], [2.5, 0.108], [2.8, 0.069], [3.09, 0.039], [3.38, 0.02], [3.68, 0.003], [4, 0], [23, 0], [24, 0.06], [25, 0.11], [26, 0.16], [27, 0.27], [28, 0.43], [29, 0.64], [30, 0.86], [32, 1.285], [34, 1.88], [36, 2.37], [37, 2.74], [37.3, 2.8], [37.45, 2.9], [37.57, 2.95]])


def _curve(pts):
    """The preview's monotone cubic through the outline points (profile.js curve())."""
    xs, ys = pts[:, 0], pts[:, 1]
    n = len(xs)
    d = np.diff(ys) / np.diff(xs)
    mm = np.empty(n)
    mm[0], mm[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        mm[i] = 0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2
    for i in range(n - 1):
        if not d[i]:
            mm[i] = mm[i + 1] = 0
            continue
        a, b = mm[i] / d[i], mm[i + 1] / d[i]
        h = a * a + b * b
        if h > 9:
            t = 3 / np.sqrt(h)
            mm[i], mm[i + 1] = t * a * d[i], t * b * d[i]

    def f(x):
        x = np.clip(np.asarray(x, float), xs[0], xs[-1])
        i = np.clip(np.searchsorted(xs, x, side='left') - 1, 0, n - 2)
        hx = xs[i + 1] - xs[i]
        t = (x - xs[i]) / hx
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * hx * mm[i] + (-2 * t3 + 3 * t2) * ys[i + 1]
                + (t3 - t2) * hx * mm[i + 1])
    return f


TOP_AT, BOT_AT = _curve(_TOP), _curve(_BOT)


def rows_per_m(m):
    """Rows per metre round the fuselage at m metres from the nose: the strip's rows run crown to
    keel whatever the girth, so where the fuselage narrows each row covers less of it."""
    h = TOP_AT(m) - BOT_AT(m)
    return 921.6 / (np.pi * max(h, 1.0) / 2)


# rows: camouflage above, Night below. The line is the wing's mid-thickness where it meets the
# fuselage (1.2 m above the keel of a 4.14 m fuselage, seen from the side), so the camouflage comes
# down the side to the wing line and the belly is black
DEMARC = 588

NOSE_ROWS = [84, 290, 545, 847]
NOSE_BEND = [
    [500, 79.5, 165.6, 370.5, 817], [600, 72, 163.3, 380.5, 817], [700, 67, 162.7, 387.5, 817],
    [800, 64, 162.3, 396, 817], [900, 64, 168, 415, 817], [1000, 67, 195, 447, 817.5],
    [1100, 72.5, 228, 485.5, 831], [1200, 78.5, 265, 518.5, 840.5], [1300, 82.5, 282.5, 537.5, 845.5],
    [1400, 84.5, 289.5, 544.5, 847], [1500, 84.5, 290.5, 545.5, 847.5],
]


def nose_rows(from_nose):
    """Sheet rows of the straight strip's rows 0, 84, 290, 545, 847, 921 at this distance from the
    nose (the kit's guide lines bend up toward the nose; the same table as the preview)."""
    k = max(500, min(1500, from_nose))
    i = 0
    while NOSE_BEND[i + 1][0] < k:
        i += 1
    A, B = NOSE_BEND[i], NOSE_BEND[i + 1]
    f = (k - A[0]) / (B[0] - A[0])
    return [0] + [A[j + 1] + (B[j + 1] - A[j + 1]) * f for j in range(4)] + [921]


def bend(strip, nose_at_left):
    """Straight-strip artwork onto the sheet's bent nose: sheet row ky shows straight row y where
    the preview's noseRow(x, y) = ky."""
    out = strip.copy()
    straight = [0] + NOSE_ROWS + [921]
    ys = np.arange(strip.shape[0], dtype=np.float32)
    for x in range(1500):
        col = x if nose_at_left else S - 1 - x
        sheet_rows = nose_rows(x)
        src = np.interp(ys, sheet_rows, straight)
        for c in range(3):
            out[:, col, c] = np.interp(src, ys, strip[:, col, c])
    return out


def bomb_icon(w=80, h=160):
    """A tally bomb, nose down: body, tail fins."""
    from PIL import ImageDraw
    im = Image.new('RGBA', (w * 4, h * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = tuple(int(v) for v in TALLY) + (255,)
    W, H = w * 4, h * 4
    d.ellipse([W * 0.18, H * 0.30, W * 0.82, H * 1.0], fill=c)
    d.rectangle([W * 0.18, H * 0.30, W * 0.82, H * 0.62], fill=c)
    d.polygon([(W * 0.22, H * 0.32), (W * 0.36, H * 0.08), (W * 0.64, H * 0.08), (W * 0.78, H * 0.32)], fill=c)
    d.rectangle([W * 0.08, H * 0.0, W * 0.92, H * 0.10], fill=c)
    d.rectangle([W * 0.44, H * 0.0, W * 0.56, H * 0.32], fill=c)
    return im.resize((w, h), Image.LANCZOS)


# RAF Sky: the codes are on the camouflage now, where dull red would hardly show
SKY = (196, 204, 170)


def tint(im, rgb):
    """The same image in one colour, keeping its alpha."""
    out = Image.new('RGBA', im.size, tuple(rgb) + (0,))
    out.putalpha(im.getchannel('A'))
    return out


class Level:
    """Artwork drawn as seen from the side, level with the aircraft (metres: m aft from the nose, z up
    from the keel line), then wrapped onto a side's straight strip the way the preview views it: row r
    is seen at a fraction (1 - cos(pi r / 921)) / 2 of the way down from the crown to the keel."""

    def __init__(self, m0, m1, z_top, z_bot, ppm, left):
        self.m0, self.m1, self.zt, self.P, self.left = m0, m1, z_top, ppm, left
        self.W, self.H = int(np.ceil((m1 - m0) * ppm)) + 2, int(np.ceil((z_top - z_bot) * ppm)) + 2
        self.rgb = np.zeros((self.H, self.W, 3), np.float32)       # premultiplied by alpha
        self.a = np.zeros((self.H, self.W, 3), np.float32)

    def _x(self, m):                            # image x: left is forward on the left side, aft on the right
        return (m - self.m0) * self.P if self.left else (self.m1 - m) * self.P

    def disc(self, m, z, rings):
        cx, cy = self._x(m), (self.zt - z) * self.P
        disc(self.rgb, cx, cy, rings, self.P, self.P)
        disc(self.a, cx, cy, [(rings[0][0], (255, 255, 255))], self.P, self.P)

    def put(self, im, m_a, m_b, z_mid, h_m):
        x0 = min(self._x(m_a), self._x(m_b))
        y0 = (self.zt - z_mid - h_m / 2) * self.P
        paste(self.rgb, im, x0, y0, (m_b - m_a) * self.P, h_m * self.P)
        paste(self.a, tint(im, (255, 255, 255)), x0, y0, (m_b - m_a) * self.P, h_m * self.P)

    def wrap(self, canvas, m_at):
        from scipy.ndimage import map_coordinates, gaussian_filter
        Wc = canvas.shape[1]
        xs = np.arange(Wc) + 0.5
        ms = np.array([m_at(x) for x in xs])
        cols = np.flatnonzero((ms >= self.m0) & (ms <= self.m1))
        if not len(cols):
            return
        m = ms[cols]
        top, bot = TOP_AT(m), BOT_AT(m)
        r = np.arange(921)[:, None]
        z = top[None, :] - (1 - np.cos(np.pi * r / 921)) / 2 * (top - bot)[None, :]
        iy = (self.zt - z) * self.P - 0.5
        ix = np.broadcast_to(self._x(m)[None, :] - 0.5, iy.shape)
        # soften to the strip's resolution before sampling, so nothing aliases
        sy, sx = self.P / 150 / 2.5, self.P / FUS_PPM_X / 2.5
        al = map_coordinates(gaussian_filter(self.a[..., 0], (sy, sx)), [iy, ix], order=1, cval=0) / 255
        al = np.clip(al, 0, 1)[..., None]
        col = np.stack([map_coordinates(gaussian_filter(self.rgb[..., k], (sy, sx)), [iy, ix], order=1, cval=0)
                        for k in range(3)], -1)
        sub = canvas[:921, cols]
        canvas[:921, cols] = sub * (1 - al) + col


PLAIN = {}


def side(left):
    """One side of the fuselage, straight, as seen: 8192 px long, crown at row 0."""
    H, W = 922, 8192
    c = np.empty((H, W, 3), np.float32)
    c[...] = NIGHT
    cam = camo_rgb(DEMARC + 4, W, FUS_PPM_X, FUS_PPM_Y, 11 if left else 12)
    t = np.clip(DEMARC - np.arange(DEMARC + 4) + 0.5, 0, 1)[:, None, None]
    c[:DEMARC + 4] = cam * t + c[:DEMARC + 4] * (1 - t)
    PLAIN[left] = c.copy()                      # the paint before any markings
    X, Y = FUS_PPM_X, FUS_PPM_Y
    m_at = (lambda x: x / X) if left else (lambda x: (8192 - x) / X)
    Yat = lambda x: rows_per_m(m_at(x))
    rear = 4096 if left else 0                  # where the rear strip starts on this canvas
    flip = (lambda x: rear + x) if left else (lambda x: 4096 - x)   # rear-strip x as on the left side
    # the code group "RJ (roundel) L", read the same way from either side, centred on the window line,
    # its aft end 0.3 m forward of the rear door (door from rear-strip x 2243). It is drawn as seen
    # from the side, level, then wrapped onto the strip, so it stays straight where the belly sweeps up
    P, GAP, R_M, H_M = 400, 0.19, 1.0, 1.05
    m_end = (4096 + 2243) / X - 0.3
    rj, el = tint(trim(rgba('txt-code-RJ')), SKY), tint(trim(rgba('txt-code-L')), SKY)
    w_of = lambda im: H_M * im.size[0] / im.size[1] * 1.04
    aft, fwd = (el, rj) if left else (rj, el)  # the letters next to the door, and the ones forward
    m_rc = m_end - w_of(aft) - GAP - R_M        # roundel centre, metres from the nose
    m_fwd = m_rc - R_M - GAP - w_of(fwd)
    z_mid = 2.555                               # the cabin windows' centre line there, above the keel
    z_top = z_mid + R_M + 0.05
    g = Level(m_fwd, m_end, z_top, z_mid - R_M - 0.05, P, left)
    g.disc(m_rc, z_mid, type_c1(R_M))
    g.put(fwd, m_fwd, m_fwd + w_of(fwd), z_mid, H_M)
    g.put(aft, m_end - w_of(aft), m_end, z_mid, H_M)
    g.wrap(c, m_at)
    # serial under the tailplane
    paste_m(c, rgba('txt-serial'), flip(2960), 668, 0.45, X, Yat(flip(3200)), 'l' if left else 'r')
    if left:
        # bomb tally, 21 ops, three rows aft of the crew door, below the windows
        icon = bomb_icon()
        for r in range(3):
            for i in range(7 if r < 2 else 7):
                paste(c, icon, 1245 + i * 58, 438 + r * 54, 0.17 * X, 0.31 * Y)
        # nose art: Midnight Mae under the cockpit, her name below her
        # (mirrored, so her raised legs are aft, clear of the cockpit windows the nose bend lifts
        # the art toward)
        paste_m(c, rgba('mae').transpose(Image.FLIP_LEFT_RIGHT), 699, 480, 2.2, X, Y)
        paste_m(c, rgba('txt-name-mae'), 699, 684, 0.5, X, Y)
    else:
        # Ruby's Revenge under the right-hand cockpit, her name aft of her
        nose = 4096        # right front strip starts here; its x runs nose (4096) to mid (0)
        # (kept below and aft of the cockpit windows, which the nose bend lifts the art toward)
        paste_m(c, rgba('ruby'), nose + 3298, 590, 2.3, X, Y)
        paste_m(c, rgba('txt-name-ruby'), nose + 2960, 700, 0.44, X, Y)
    return c


def fuselage():
    img = load('a320_fuselage')
    z = zones('a320_fuselage')
    L, R = side(True), side(False)
    plain = img.copy()
    for out, Ls, Rs in ((img, L, R), (plain, PLAIN[True], PLAIN[False])):
        out[0:922] = bend(Ls[:, :4096], True)
        out[922:1843] = Ls[:921, 4096:]
        out[1843:2765] = bend(Rs[:, 4096:], False)
        out[2765:3686] = Rs[:921, :4096]
        out[3686:] = NIGHT                      # belly fairing
    mask = z != 0
    mask[3686:] = True
    weather(img, mask, 21)
    weather(plain, mask, 21)
    PLAIN['fuselage'] = plain
    return img


# ------------------------------------------------------------------ wings

def wings():
    img = load('a320_wings')
    z = zones('a320_wings')
    paint = z != 0
    img[paint] = NIGHT
    top = np.zeros_like(paint)
    top[:1150] = True
    cam = camo_rgb(1150, S, 115, 115, 31)
    m = paint[:1150]
    img[:1150][m] = cam[m]
    # Type B roundels on the upper wings, outboard, clear of the slats' bare edge
    r_m, ppm = 1.15, 115
    for x, flip in ((950, False), (S - 1 - 950, True)):
        col = z[:1150, x]
        keep = np.nonzero(col == 2)[0]
        le = keep[keep < 900].max() if len(keep[keep < 900]) else 520
        cy = le + 22 + r_m * ppm
        disc(img, x, cy, type_b(r_m), ppm, ppm)
    # the winglets: Night, with Vera on their outer faces
    vera = rgba('vera')
    tip = np.zeros((1036, 1000, 3), np.float32)
    tip[...] = img[3060:4096, 0:1000]
    paste_m(tip, vera, 470, 3700 - 3060, 0.85, 408, 310)
    keep_paint = paint[3060:4096, 0:1000]
    img[3060:4096, 0:1000][keep_paint] = tip[keep_paint]
    tip = np.ascontiguousarray(img[3060:4096, 2080:3081][:, ::-1])
    paste_m(tip, vera, 470, 3700 - 3060, 0.85, 408, 310)
    tip = tip[:, ::-1]
    keep_paint = paint[3060:4096, 2080:3081]
    img[3060:4096, 2080:3081][keep_paint] = tip[keep_paint]
    weather(img, paint, 32)
    return img


# ------------------------------------------------------------------ tail

def tail():
    img = load('a320_tail')
    z = zones('a320_tail')
    paint = z != 0
    img[paint] = NIGHT
    # tailplanes' upper surfaces: camouflage (the undersides below row 3100 stay Night)
    cam = camo_rgb(1000, S, 245, 245, 41)
    m = paint[2100:3100]
    img[2100:3100][m] = cam[m]
    # fin flash, red leading, 11:3:11, on both faces of the fin
    for x0, sgn in ((945, 1), (S - 1 - 945, -1)):
        xs = [x0, x0 + sgn * 203, x0 + sgn * 258, x0 + sgn * 461]
        for (a, b), c in zip(zip(xs[:-1], xs[1:]), (R_RED, R_WHITE, R_BLUE)):
            lo, hi = min(a, b), max(a, b)
            img[1310:1700, lo:hi] = c
    weather(img, paint, 43)
    return img


# ------------------------------------------------------------------ engines

ENG = {'a320_engines_cfm': (3.2, 1.1), 'a320_engines_iae': (4.6, 1.0), 'a320_engines_leap': (3.53, 1.37)}


def engines(name):
    img = load(name)
    z = zones(name)
    L, r = ENG[name]
    X, Y = 3572 / L, 614 / (np.pi * r)
    paint = z != 0
    paint[2458:3072] = False                     # the engine insides: left as they are
    img[paint] = NIGHT
    band = int(0.30 * 614)                       # camouflage on the top of each nacelle
    for top, down in ((0, 1), (1228, -1), (1229, 1), (2457, -1)):
        rows = slice(top, top + band) if down > 0 else slice(top - band + 1, top + 1)
        cam = camo_rgb(band, S, X, Y, 50 + top)
        m = paint[rows]
        img[rows][m] = cam[m]
    # pin-ups on the outer faces, name below: Lucky Lil on the left engine, Pistol Peggy on the right
    for row0, fig, nm, flip in ((0, 'lil', 'lil', False), (1229, 'peggy', 'peggy', True)):
        seg = img[row0:row0 + 614].copy()
        cx_fig, cx_name = (1250, 1390) if not flip else (S - 1 - 1250, S - 1 - 1390)
        paste_m(seg, rgba(fig), cx_fig, 382, 1.6, X, Y)
        nm_im = trim(rgba('txt-name-' + nm))
        # the name fits the cowl between the inlet and the reverser doors
        h_m = min(0.42, 1.8 / (nm_im.size[0] / nm_im.size[1]))
        paste_m(seg, nm_im, cx_name, 568, h_m, X, Y)
        m = paint[row0:row0 + 614]
        img[row0:row0 + 614][m] = seg[m]
    weather(img, paint, 60)
    return img


def finish(name, img, flatten=False):
    """Lay the kit's DETAILS layer on top (doors, panel lines; its stencil markings light, as on
    dark paint), and keep windows, doors and sensors free of paint edges."""
    zr = np.array(Image.open(ZON + name + '.zones.png'))
    z = zr & 3
    if flatten:
        keep = z == 2
        lab, n = nd.label(keep)
        sizes = nd.sum(keep, lab, index=np.arange(n + 1))
        small = ((sizes >= 200) & (sizes <= 60000))[lab] & keep
        gx = np.zeros(z.shape, np.float32)
        gy = np.zeros(z.shape, np.float32)
        gx[:, 1:-1] = np.abs(img[:, 2:] - img[:, :-2]).max(2)
        gy[1:-1] = np.abs(img[2:] - img[:-2]).max(2)
        E = (gx + gy) > 60
        # areas close together (the cockpit windows) are done as one group, in one flat colour,
        # with a few px round them, so no paint edge touches them
        pad = 8
        glab, gn = nd.label(nd.binary_dilation(small, iterations=pad))
        for i, o in enumerate(nd.find_objects(glab), 1):
            g = glab[o] == i
            km = g & small[o]
            if (E[o] & km).sum() < 15:
                continue
            sub = img[o]
            # filled with the plain paint under the markings (camouflage or Night). Where a marking
            # (the codes, the roundel) crosses a window it is left alone: painted across the window,
            # as the real codes were, rather than cut round it in a flat patch
            if 'fuselage' in PLAIN:
                base = PLAIN['fuselage'][o]
                if (np.abs(sub[km] - base[km]).max(1) > 40).mean() > 0.1:
                    continue
            else:
                base = sub
            sub[g] = np.median(base[km], axis=0)
            print(f'  flattened {name} x {o[1].start}-{o[1].stop} y {o[0].start}-{o[0].stop}', flush=True)
        # the strips meet at rows 921/922, 1842/1843, 2764/2765: where that seam is keep-clear,
        # paint the keel and crown lines either side of it plain Night (never seen)
        for b in (921, 1842, 2764):
            cols = (z[b] == 2) | (z[b + 1] == 2)
            img[b - 2:b + 3, cols] = NIGHT
    D = np.array(Image.open(ZON + name + '.details.png').convert('RGBA')).astype(np.float32)
    t = D[..., 3:4] / 255
    col = D[..., :3].copy()
    light = np.array(json.load(open(ZON + 'index.json'))['markingLight'], np.float32)
    marks = (zr & 0x80) > 0
    col[marks] = light
    return img * (1 - t) + col * t


def main():
    os.makedirs(OUT, exist_ok=True)
    sheets = {'a320_fuselage': fuselage, 'a320_wings': wings, 'a320_tail': tail}
    for n in ENG:
        sheets[n] = (lambda n=n: engines(n))
    only = sys.argv[2:] or list(sheets)
    for n in only:
        im = finish(n, sheets[n](), flatten=(n == 'a320_fuselage'))
        Image.fromarray(np.clip(im, 0, 255).astype(np.uint8)).save(os.path.join(OUT, n + '.png'), optimize=False)
        print('wrote', n, flush=True)
    json.dump({'name': 'RJ-L Midnight Mae (RAF night bomber)', 'registration': 'QZ-717', 'selcal': 'BK-FR',
               'registrationPaint': 'painted'}, open(os.path.join(OUT, 'nvan-livery.json'), 'w'), indent=2)


if __name__ == '__main__':
    main()
