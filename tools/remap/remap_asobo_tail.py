# NVAN a320_tail <- Asobo A320neo FUSELAGE_ALBD fin island (both sides joined along the trailing edge).
import sys, json, numpy as np
from PIL import Image
from scipy import ndimage as ndi
from remap_fenix_tail import fit
from remap_fenix import fill
Image.MAX_IMAGE_PIXELS = None
NOFIT = True

def islands():
    a = np.asarray(Image.open('asobo/A320NEO_AIRFRAME_FUSELAGE_ALBD.1k.png').convert('RGB')).astype(float)
    bg = np.array([226, 229, 232.])
    m = np.abs(a - bg).sum(-1) > 18
    m = ndi.binary_closing(m, iterations=2)
    lab, _ = ndi.label(ndi.binary_erosion(m, iterations=1))
    fin = ndi.binary_dilation(lab == lab[250, 830], iterations=1) & m
    fin = ndi.binary_fill_holes(fin)
    fin[:, :760] = False
    fin[:92] = False   # parts packed above the fin tip
    ys, xs = np.nonzero(fin)
    # trailing edge: the column where the two sides meet, near the middle of the island
    cx = 888
    left = fin.copy(); left[:, cx:] = False
    right = fin.copy(); right[:, :cx] = False
    return {'port': left, 'stbd': right}

def main(res):
    t = np.load(f'g_a320_tail_{res}.npz'); pos, nrm, node, names = t['pos'], t['nrm'], t['node'], list(t['names'])
    fin = np.isin(node, [names.index(n) for n in ('fin', 'rudder', 'dorsal_fillet')])
    isl = islands()
    for k, v in isl.items(): Image.fromarray((v * 255).astype(np.uint8)).save(f'asobo_island_{k}.png')
    zy = np.stack([pos[..., 2][fin], pos[..., 1][fin]], -1)
    z0, z1, y0, y1 = zy[:, 0].min(), zy[:, 0].max(), zy[:, 1].min(), zy[:, 1].max()
    fits = {}
    for side in ('port', 'stbd'):
        ys, xs = np.nonzero(isl[side]); bx0, bx1, by0, by1 = xs.min(), xs.max(), ys.min(), ys.max()
        if side == 'port':   # nose (z1) left, root at the bottom
            A0 = np.array([[(bx1 - bx0) / (z0 - z1), 0, bx0 - (bx1 - bx0) / (z0 - z1) * z1],
                           [0, (by0 - by1) / (y1 - y0), by1 - (by0 - by1) / (y1 - y0) * y0]])
        else:                # nose right, root at the bottom
            A0 = np.array([[(bx1 - bx0) / (z1 - z0), 0, bx0 - (bx1 - bx0) / (z1 - z0) * z0],
                           [0, (by0 - by1) / (y1 - y0), by1 - (by0 - by1) / (y1 - y0) * y0]])
        fits[side] = A0 if NOFIT else fit(zy, isl[side], A0)
        print(side, fits[side].round(3).tolist())
    out = np.full((res, res, 3), np.nan, np.float32); out[..., 0] = -1
    side_port = np.where(np.abs(nrm[..., 0]) > 0.2, nrm[..., 0] > 0, pos[..., 0] > 0)
    for side, sel in (('port', fin & side_port), ('stbd', fin & ~side_port)):
        A = fits[side]
        uv = np.stack([pos[..., 2][sel], pos[..., 1][sel]], -1) @ A[:, :2].T + A[:, 2]
        ok = isl[side][np.clip(uv[:, 1].astype(int), 0, 1023), np.clip(uv[:, 0].astype(int), 0, 1023)]
        idx = np.argwhere(sel)[ok]
        out[idx[:, 0], idx[:, 1], 0] = 0
        out[idx[:, 0], idx[:, 1], 1] = uv[ok, 0] / 1024
        out[idx[:, 0], idx[:, 1], 2] = uv[ok, 1] / 1024
    out = fill(out, pos, fin)
    out[~fin] = (-1, np.nan, np.nan)
    np.save(f'map_asobo_a320_tail_{res}.npy', out)

if __name__ == '__main__':
    main(int(sys.argv[1]))
