# Direct Fenix A320 -> NVAN A320 Professional conversion, done here in Python (not through the app).
#   python direct.py <out dir> <package.zip | folder> [...]
# For each Fenix livery in the packages: the six NVAN sheets (4096² RGB PNG) and nvan-livery.json, in a folder and a
# ZIP. Fuselage and fin come from lookup maps baked from NVAN's 3D model (remap_fenix.py, remap_fenix_tail.py);
# wings, tailplanes and engines take the livery's colour on NVAN's white aircraft; NVAN's details go where the
# livery has none of its own.
import sys, os, io, re, json, zipfile, hashlib, numpy as np
from PIL import Image
from scipy import ndimage as ndi
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from apply import upsample_map
Image.MAX_IMAGE_PIXELS = None
KIT = os.path.join(HERE, '..', 'app', 'kit')
S = 4096
MAP_RES = int(os.environ.get('MAP_RES', '2048'))
WING = ('A32X_WING_ALBD', [[0.27, 0.47, 0.04, 0.04], [0.30, 0.57, 0.04, 0.04], [0.35, 0.76, 0.04, 0.04]])
COWL = ('A320_CFM_COWLING_ALBD', [[0.08, 0.04, 0.04, 0.04], [0.28, 0.06, 0.04, 0.04], [0.68, 0.04, 0.04, 0.04], [0.28, 0.49, 0.04, 0.04], [0.78, 0.49, 0.04, 0.04]])
SEAMS = [921.5, 1843.0, 2764.0]
SELCAL_LETTERS = 'ABCDEFGHJKLMPQRS'

# ---------------------------------------------------------------- packages
def files_of(pkg):
    if os.path.isdir(pkg):
        out = []
        for root, _, fs in os.walk(pkg):
            for f in fs:
                p = os.path.join(root, f)
                out.append((os.path.relpath(p, pkg).replace('\\', '/'), (lambda p=p: open(p, 'rb').read())))
        return out
    z = zipfile.ZipFile(pkg)
    return [(n, (lambda n=n: z.read(n))) for n in z.namelist() if not n.endswith('/')]

def key_of(path):
    return re.sub(r'(\.(png|dds|ktx2?|tif|tga))+$', '', path.split('/')[-1], flags=re.I).upper()

def liveries(pkg):
    fs = files_of(pkg)
    dirs = {}
    for p, rd in fs:
        if re.search(r'\.(dds|ktx2|png)$', p, re.I):
            dirs.setdefault(p.rsplit('/', 1)[0] if '/' in p else '', {})[key_of(p)] = rd
    cfgs = [(p, rd) for p, rd in fs if re.search(r'(aircraft|livery)\.cfg$', p, re.I)]
    for d, tex in sorted(dirs.items()):
        if 'A320_FUSE_1_ALBD' not in tex or 'A320_TAIL_ALBD' not in tex: continue
        near = [c for c in cfgs if d.startswith(c[0].rsplit('/', 1)[0] + '/') or d == c[0].rsplit('/', 1)[0]]
        near.sort(key=lambda c: -len(c[0]))
        cfg = near[0][1]().decode('utf-8', 'replace') if near else ''
        yield d, tex, cfg

def meta_of(cfg, d):
    val = lambda k: (re.search(r'^\s*%s\s*=\s*"?([^"\r\n;]*)"?' % k, cfg, re.M | re.I) or [None, ''])[1].strip()
    name = val('ui_variation') or val('name') or val('atc_airline') or val('title') or d.split('/')[-2]
    reg = val('atc_id').upper().replace(' ', '')
    m = re.search(r'^\s*[a-z_]*selcal[a-z_]*\s*=\s*"?([A-Za-z]{2}-?[A-Za-z]{2})"?', cfg, re.M | re.I)
    sel = m.group(1).upper().replace('-', '') if m else ''
    if len(sel) != 4 or len(set(sel)) != 4 or any(c not in SELCAL_LETTERS for c in sel):
        # no SELCAL in the livery: a valid one, the same every time for this registration
        rng = np.random.default_rng(int(hashlib.sha1((reg or name).encode()).hexdigest()[:8], 16))
        sel = ''.join(rng.choice(list(SELCAL_LETTERS), 4, replace=False))
    selcal = ''.join(sorted(sel[:2])) + '-' + ''.join(sorted(sel[2:]))
    return {'name': name, 'registration': reg, 'selcal': selcal, 'registrationPaint': 'painted'}

def decode(rd):
    im = Image.open(io.BytesIO(rd()))
    im.load()
    if im.size == (1, 1): return None
    im = im.convert('RGB')
    while im.size[0] > S: im = im.reduce(2)      # box average, as the source is drawn at about NVAN's density
    if im.size != (S, S): im = im.resize((S, S), Image.BOX)
    return np.asarray(im)

# ---------------------------------------------------------------- kit
_kit = {}
def kit(sheet, layer):
    k = (sheet, layer)
    if k not in _kit:
        _kit[k] = np.asarray(Image.open(os.path.join(KIT, f'{sheet}.{layer}.png')))
    return _kit[k]

def paintable(sheet):
    z = kit(sheet, 'zones')
    return ((z & 3) == 1) | ((z & 3) == 2)

def tint(sheet, colour, mask=None):
    W = kit(sheet, 'white').astype(np.float32)
    out = W.copy()
    m = paintable(sheet) if mask is None else mask & paintable(sheet)
    out[m] = np.minimum(255, np.round(np.array(colour, np.float32) * np.minimum(1.04, W[m] / 246)))
    return out

def sample_colour(img, rects):
    h, w = img.shape[:2]
    px = []
    for x0, y0, rw, rh in rects:
        X0, Y0, X1, Y1 = int(x0 * w), int(y0 * h), int(np.ceil((x0 + rw) * w)), int(np.ceil((y0 + rh) * h))
        st = max(1, (X1 - X0) // 64)
        px.append(img[Y0:Y1:st, X0:X1:st].reshape(-1, 3))
    px = np.concatenate(px)
    return [int(np.sort(px[:, c])[len(px) // 2]) for c in range(3)]

def solid_details(sheet):
    k = (sheet, 'solid')
    if k not in _kit:
        a = kit(sheet, 'details')[..., 3] > 0
        lab, n = ndi.label(a)
        sizes = ndi.sum(a, lab, range(1, n + 1))
        keep = np.zeros(n + 1, bool)
        for i, sl in enumerate(ndi.find_objects(lab), 1):
            box = (sl[0].stop - sl[0].start) * (sl[1].stop - sl[1].start)
            keep[i] = sizes[i - 1] >= 20000 and sizes[i - 1] >= 0.5 * box
        _kit[k] = keep[lab]
    return _kit[k]

def lay_details(sheet, rgb, sourced):
    D = kit(sheet, 'details').astype(np.float32)
    a = D[..., 3] / 255
    if sourced is None:
        # a tinted sheet: NVAN's details go back on top where the colour hid them
        Z = kit(sheet, 'zones')
        chk = (D[..., 3] == 255) & ((Z & 0x80) == 0)
        vis = (np.abs(rgb[chk] - D[..., :3][chk]).max(-1) <= 12).mean() if chk.any() else 1
        if vis >= 0.5: return rgb
        m = a > 0
    else:
        # the livery's own doors, panel lines and markings stay; NVAN's go only where nothing came from the livery,
        # and on NVAN-only solid surfaces (the stabiliser fairing, the light and glass swatches)
        m = (a > 0) & (~sourced | solid_details(sheet))
    rgb[m] = D[..., :3][m] * a[m, None] + rgb[m] * (1 - a[m, None])
    return rgb

# ---------------------------------------------------------------- remapped sheets
def sample(src, u, v):
    x = np.clip(u * S - 0.5, 0, S - 1.001); y = np.clip(v * S - 0.5, 0, S - 1.001)
    x0 = x.astype(int); y0 = y.astype(int); fx = (x - x0)[:, None]; fy = (y - y0)[:, None]
    g = lambda yy, xx: src[yy, xx].astype(np.float32)
    return (g(y0, x0) * (1 - fx) + g(y0, x0 + 1) * fx) * (1 - fy) + (g(y0 + 1, x0) * (1 - fx) + g(y0 + 1, x0 + 1) * fx) * fy

_maps = {}
def the_map(name, reg=''):
    # a livery's own fuselage map (its nose takes paint from a station plain in that livery) if one was built
    own = os.path.join(HERE, f'map_fenix_{name}_{MAP_RES}_{reg}.npy')
    path = own if reg and os.path.exists(own) else os.path.join(HERE, f'map_fenix_{name}_{MAP_RES}.npy')
    if path not in _maps:
        _maps.clear()
        _maps[path] = upsample_map(np.load(path), S)
        print('   map', os.path.basename(path))
    return _maps[path]

def fix_seams(rgb, sourced, res):
    f = res / S
    def keel_read(r):
        return (min(res - 1, max(0, round((r + 0.5) * f - 0.5))) + 0.5) / f
    for b in SEAMS:
        rows = range(int(b) - 6, int(b) + 7)
        kr = {r: keel_read(r) < b for r in rows}
        keel_src = max(r for r in rows if r + 1 <= b and kr[r])
        crown_src = min(r for r in rows if r >= b and not kr[r])
        for r in rows:
            keel, crown = r + 1 <= b, r >= b
            if keel and not kr[r]: rgb[r] = rgb[keel_src]; sourced[r] = sourced[keel_src]
            elif crown and kr[r]: rgb[r] = rgb[crown_src]; sourced[r] = sourced[crown_src]
            elif not keel and not crown:
                rgb[r] = (rgb[keel_src] + rgb[crown_src]) / 2; sourced[r] = sourced[keel_src] | sourced[crown_src]

# ---------------------------------------------------------------- overwing exits
# NVAN's exit doors on the fuselage sheet (rows, cols: the door frames in a320_fuselage.details), port then starboard.
EXIT_DOORS = [(327, 482, 3102, 3211), (327, 482, 3288, 3397), (2170, 2325, 699, 808), (2170, 2325, 885, 994)]
EXIT_WIN = np.array([206, 211, 217])    # NVAN's exit window, as its white livery paints it
def exit_doors(rgb):
    """Fenix paints its own exit doors: a lighter panel outline 10 px off NVAN's frame, a shaded window 'fan' larger
    and higher than NVAN's window, and on some liveries (Iberia) a door shadow up to 25 px outside the frame. On NVAN's
    model they clash with its door. Over both doors of a side and the gap between them (plus a margin), the livery's
    paint either side is carried across along the stripes' slope, and replaces what is only shading of it (the same
    hue, lighter or darker); real livery colour there (Air France's red slash, a letter) stays. A row whose two sides
    differ keeps its own paint. Then NVAN's window and handle marking go on each door."""
    D = kit('a320_fuselage', 'details').astype(np.float32)
    W = kit('a320_fuselage', 'white').astype(np.float32)[..., :3]
    mr, mc, sw = 26, 26, 26          # Iberia's door shadow reaches 23 px above the frame
    for side in (EXIT_DOORS[:2], EXIT_DOORS[2:]):
        R0, R1 = side[0][0] - mr, side[0][1] + mr
        C0, C1 = min(d[2] for d in side) - mc, max(d[3] for d in side) + mc
        L = np.median(rgb[R0:R1, C0 - 6 - sw:C0 - 6], axis=1)
        Rt = np.median(rgb[R0:R1, C1 + 6:C1 + 6 + sw], axis=1)
        # stripes slope a pixel or two across the doors: find the row shift k that best matches the two sides, and
        # fill along that slope (thin cheatlines, like Air France's tricolour, broke up when matched row for row)
        rows = np.arange(R1 - R0, dtype=np.float32)
        at = lambda A, r: np.stack([np.interp(np.clip(r, 0, len(A) - 1), rows, A[:, c]) for c in range(3)], -1)
        ks = np.arange(-6, 6.01, 0.25)
        k = ks[int(np.argmin([np.abs(at(L, rows - kk / 2) - at(Rt, rows + kk / 2)).sum() for kk in ks]))]
        t = (np.arange(C0, C1) - C0 + 0.5) / (C1 - C0)
        lr = rows[:, None] - k * t[None, :]
        Lv = at(L, lr.ravel()).reshape(lr.shape + (3,)); Rv = at(Rt, (lr + k).ravel()).reshape(lr.shape + (3,))
        fill = Lv * (1 - t[None, :, None]) + Rv * t[None, :, None]
        same = np.abs(Lv - Rv).max(-1) <= 28
        same = (same.mean(1) > 0.6)[:, None]                  # per row: pixel by pixel it flickered
        # shading or a real colour? compare the colour's direction (hue and saturation), not its brightness
        own = rgb[R0:R1, C0:C1]
        un = lambda A: A / (np.linalg.norm(A, axis=-1, keepdims=True) + 1e-6)
        ang = np.degrees(np.arccos(np.clip((un(own) * un(fill)).sum(-1), -1, 1)))
        keep = (ang > 8) & (own.max(-1) > 40)
        keep = ndi.binary_dilation(keep, iterations=2)
        # feather 4 px at the region's edge so no seam shows against the livery's own grain
        yy, xx = np.mgrid[R0:R1, C0:C1]
        edge = np.minimum.reduce([yy - R0, R1 - 1 - yy, xx - C0, C1 - 1 - xx]).astype(np.float32)
        w = (np.clip((edge + 1) / 4, 0, 1) * same * ~keep)[..., None]
        rgb[R0:R1, C0:C1] = fill * w + own * (1 - w)
    for r0, r1, c0, c1 in EXIT_DOORS:
        win = np.abs(W[r0:r1, c0:c1] - EXIT_WIN).max(-1) <= 12
        rgb[r0:r1, c0:c1][win] = W[r0:r1, c0:c1][win]
        d = D[r0:r1, c0:c1]; a = d[..., 3:] / 255
        red = (d[..., 3] > 0) & (d[..., 0] > d[..., 1] + 60)        # the handle marking, not the grey frame
        blk = rgb[r0:r1, c0:c1]
        blk[red] = d[..., :3][red] * a[red] + blk[red] * (1 - a[red])
    return rgb

def remapped(sheet, mapname, sources, rest=None, reg=''):
    M = the_map(mapname, reg)
    rgb = kit(sheet, 'white').astype(np.float32).copy()
    if rest is not None:
        rgb = tint(sheet, rest)
    sid = M[..., 0]
    sourced = np.zeros((S, S), bool)
    for i, src in enumerate(sources):
        if src is None: continue
        sel = sid == i
        rgb[sel] = sample(src, M[..., 1][sel], M[..., 2][sel])
        sourced |= sel
    return rgb, sourced

# ---------------------------------------------------------------- one livery
def convert(d, tex, cfg, out_root):
    meta = meta_of(cfg, d)
    name = re.sub(r'[<>:"/\\|?*]', ' ', meta['name']).strip()
    out = os.path.join(out_root, name)
    os.makedirs(out, exist_ok=True)
    print(f'{name}  ({meta["registration"]}, SELCAL {meta["selcal"]})')
    get = lambda k: decode(tex[k]) if k in tex else None
    sheets = {}
    fus = [get('A320_FUSE_1_ALBD'), get('A320_FUSE_2_ALBD'), get('A320_FUSE_3_ALBD')]
    rgb, src_ = remapped('a320_fuselage', 'a320_fuselage', fus, reg=meta['registration'])
    fix_seams(rgb, src_, MAP_RES)
    exit_doors(rgb)
    sheets['a320_fuselage'] = lay_details('a320_fuselage', rgb, src_)
    del fus
    wing_img, cowl_img = get(WING[0]), get(COWL[0])
    wing = sample_colour(wing_img, WING[1]) if wing_img is not None else [246, 246, 246]
    cowl = sample_colour(cowl_img, COWL[1]) if cowl_img is not None else [246, 246, 246]
    rgb, src_ = remapped('a320_tail', 'a320_tail', [None, None, None, get('A320_TAIL_ALBD')], rest=wing)
    sheets['a320_tail'] = lay_details('a320_tail', rgb, src_)
    sheets['a320_wings'] = lay_details('a320_wings', tint('a320_wings', wing), None)
    for e in ('a320_engines_cfm', 'a320_engines_iae', 'a320_engines_leap'):
        sheets[e] = lay_details(e, tint(e, cowl), None)
    print('   wings rgb%s  engines rgb%s' % (tuple(wing), tuple(cowl)))
    zpath = os.path.join(out_root, name + '.zip')
    with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_STORED) as z:
        for sid in ('a320_fuselage', 'a320_tail', 'a320_wings', 'a320_engines_cfm', 'a320_engines_iae', 'a320_engines_leap'):
            b = io.BytesIO()
            Image.fromarray(np.clip(np.round(sheets[sid]), 0, 255).astype(np.uint8)).save(b, 'PNG', optimize=False, compress_level=6)
            open(os.path.join(out, sid + '.png'), 'wb').write(b.getvalue())
            z.writestr(sid + '.png', b.getvalue())
        js = json.dumps({k: meta[k] for k in ('name', 'registration', 'selcal', 'registrationPaint')}, indent=2) + '\n'
        open(os.path.join(out, 'nvan-livery.json'), 'w').write(js)
        z.writestr('nvan-livery.json', js)
    print('   ->', zpath)
    return out

if __name__ == '__main__':
    out_root = sys.argv[1]
    only = os.environ.get('ONLY')
    for pkg in sys.argv[2:]:
        for d, tex, cfg in liveries(pkg):
            if only and only not in d: continue
            convert(d, tex, cfg, out_root)
