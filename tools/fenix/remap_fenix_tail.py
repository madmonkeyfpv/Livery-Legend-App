# NVAN a320_tail <- Fenix A320_TAIL_ALBD: each fin side is an affine image of the fin's side view (z, y).
# Fit the two affines by overlapping NVAN's fin silhouette with Fenix's two fin islands.
import sys, json, numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.optimize import minimize
Image.MAX_IMAGE_PIXELS = None
R = 512

def islands():
    g = np.asarray(Image.open('fenix/A320_TAIL_COMP.png').reduce(8))[..., 1].astype(float)
    m = g < 110
    er = ndi.binary_erosion(m, iterations=2)
    lab, _ = ndi.label(er)
    out = {}
    for side, seed in (('port', (500, 700)), ('stbd', (400, 300))):
        l = lab[seed]
        out[side] = ndi.binary_dilation(lab == l, iterations=2) & m
    return out

def silhouette(zy, A, res=1024):
    uv = zy @ A[:, :2].T + A[:, 2]
    img = np.zeros((res, res), bool)
    i = np.clip(uv.astype(int), 0, res - 1)
    img[i[:, 1], i[:, 0]] = True
    return ndi.binary_closing(img, iterations=2)

def fit(zy, mask, A0):
    m = ndi.zoom(mask.astype(float), R / 1024, order=1) > 0.5
    dist_out = ndi.distance_transform_edt(~m)   # distance to the island, outside it
    dist_in = ndi.distance_transform_edt(m)
    sub = zy[::7]
    def cost(p):
        A = p.reshape(2, 3) * np.array([[1, 1, 1], [1, 1, 1]])
        uv = (sub @ A[:, :2].T + A[:, 2]) * (R / 1024)
        i = np.clip(uv.astype(int), 0, R - 1)
        outside = dist_out[i[:, 1], i[:, 0]].mean()
        # cover the island too: island texels far from any projected point
        cov = np.zeros((R, R), bool); cov[i[:, 1], i[:, 0]] = True
        miss = (ndi.distance_transform_edt(~cov)[m] > 3).mean()
        return outside + 20 * miss
    best = minimize(cost, A0.ravel(), method='Nelder-Mead', options={'maxiter': 3000, 'xatol': 0.01, 'fatol': 1e-4})
    print('fit cost', best.fun)
    return best.x.reshape(2, 3)

def main(res):
    t = np.load(f'g_a320_tail_{res}.npz'); pos, nrm, node, names = t['pos'], t['nrm'], t['node'], list(t['names'])
    fin = np.isin(node, [names.index(n) for n in ('fin', 'rudder', 'dorsal_fillet')])
    isl = islands()
    for k, v in isl.items(): Image.fromarray((v * 255).astype(np.uint8)).save(f'tail_island_{k}.png')
    zy = np.stack([pos[..., 2][fin], pos[..., 1][fin]], -1)
    z0, z1, y0, y1 = zy[:, 0].min(), zy[:, 0].max(), zy[:, 1].min(), zy[:, 1].max()
    fits = {}
    for side in ('port', 'stbd'):
        ys, xs = np.nonzero(isl[side]); bx0, bx1, by0, by1 = xs.min(), xs.max(), ys.min(), ys.max()
        if side == 'port':   # nose to the left, root at the bottom
            A0 = np.array([[(bx1 - bx0) / (z0 - z1), 0, bx0 - (bx1 - bx0) / (z0 - z1) * z1],
                           [0, (by0 - by1) / (y1 - y0), by1 - (by0 - by1) / (y1 - y0) * y0]])
        else:                # nose to the right, root at the top
            A0 = np.array([[(bx1 - bx0) / (z1 - z0), 0, bx0 - (bx1 - bx0) / (z1 - z0) * z0],
                           [0, (by1 - by0) / (y1 - y0), by0 - (by1 - by0) / (y1 - y0) * y0]])
        fits[side] = fit(zy, isl[side], A0)
        print(side, fits[side].round(3).tolist())
    json.dump({k: v.tolist() for k, v in fits.items()}, open('tail_affine.json', 'w'))
    out = np.full((res, res, 3), np.nan, np.float32); out[..., 0] = -1
    side_port = np.where(np.abs(nrm[..., 0]) > 0.2, nrm[..., 0] > 0, pos[..., 0] > 0)
    # Only the fin's two sides are a side view: the tip cap, the leading edge and the rudder's trailing edge face up,
    # forward or back, so their side view collapses onto the island's edge, half outside the paint (a grey block and a
    # grey-to-navy smear on the tip, white jags on the leading edge). They, and side texels within 2 px of an island
    # edge, take the paint of the nearest side texel instead (fill below). The fin's top 0.2 m lies past the islands'
    # tip edge: filled from the texels just inside it, each column copied the edge's unpainted margin (Iberia's yellow
    # tip came out white-streaked). Mapped texels stay 6 px (about 4 cm) inside an island, so the fill copies paint.
    facing = np.abs(nrm[..., 0]) > 0.5
    for side, sel in (('port', fin & side_port & facing), ('stbd', fin & ~side_port & facing)):
        A = fits[side]
        uv = np.stack([pos[..., 2][sel], pos[..., 1][sel]], -1) @ A[:, :2].T + A[:, 2]
        # the COMP mask has panel lines and fastener dots cut into the islands: not edges. Closed and filled first, else
        # the texels beside them copied a neighbour's mapping (white notches where BA's flag edges cross them)
        solid = ndi.binary_fill_holes(ndi.binary_closing(isl[side], iterations=3)) | isl[side]
        inner = ndi.binary_erosion(solid, iterations=6)
        ok = inner[np.clip(uv[:, 1].astype(int), 0, 1023), np.clip(uv[:, 0].astype(int), 0, 1023)]
        idx = np.argwhere(sel)[ok]
        out[idx[:, 0], idx[:, 1], 0] = 3
        out[idx[:, 0], idx[:, 1], 1] = uv[ok, 0] / 1024
        out[idx[:, 0], idx[:, 1], 2] = uv[ok, 1] / 1024
    from remap_fenix import fill
    have = fin
    out = fill(out, pos, have)
    # a margin round the fin's islands, in empty sheet only: the 4k sheet's edge texels fall between this map's samples
    dist, (iy, ix) = ndi.distance_transform_edt(~fin, return_indices=True)
    edge = (node < 0) & (dist <= 2)
    out[edge] = out[iy[edge], ix[edge]]
    out[~fin & ~edge] = (-1, np.nan, np.nan)
    np.save(f'map_fenix_a320_tail_{res}.npy', out)

if __name__ == '__main__':
    main(int(sys.argv[1]))
