# Island masks of Fenix's three fuselage sheets at 1k: which texels belong to the main band (A) and the belly band (B).
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
Image.MAX_IMAGE_PIXELS = None
CROWN = 3146 / 8; KEEL = 7220 / 8

def comp_mask(path):
    g = np.asarray(Image.open(path).reduce(8))[..., 1].astype(float)
    return np.abs(g - 18) > 0.6

def component(m, seed, it=2):
    er = ndi.binary_erosion(ndi.binary_closing(m, iterations=1), iterations=it)
    lab, _ = ndi.label(er)
    l = lab[seed]
    if l == 0: raise SystemExit(f'seed {seed} not in an island')
    c = ndi.binary_dilation(lab == l, iterations=it + 2) & m
    return c

def fill_small(m, area=600):
    holes = ndi.binary_fill_holes(m) & ~m
    lab, n = ndi.label(holes)
    if n == 0: return m
    sz = ndi.sum(holes, lab, range(1, n + 1))
    keep = np.concatenate([[False], sz < area])
    return m | keep[lab]

out = {}
for i, (comp, mid) in enumerate([('fenix/A320_FUSE_1_COMP.png', 700), (None, 512), ('fenix/A320_FUSE_3_COMP.png', 150)]):
    if comp:
        m = comp_mask(comp)
        ma = m.copy(); ma[768:] = False
        mb = m.copy(); mb[:768] = False
        A = component(ma, (int(CROWN) - 40, mid), it=4)
        B = component(mb, (int(KEEL), mid), it=5)
    else:
        A = np.zeros((1024, 1024), bool); A[54:736] = True
        A[55:126, 48:418] = False; A[664:736, 48:418] = False  # wing-root pieces sit in the band here
        B = np.zeros((1024, 1024), bool); B[788:1023] = True
    A &= ~B
    A = ndi.binary_fill_holes(A); B = ndi.binary_fill_holes(B)
    if i == 2:  # loose parts packed around the tail cone in the third sheet
        for x0, y0, x1, y1 in [(745, 20, 1024, 200), (370, 15, 645, 112), (735, 585, 1024, 768), (0, 700, 520, 768), (940, 285, 1024, 372), (838, 418, 1024, 496)]:
            A[y0:y1, x0:x1] = False
        # the band's outer edges run straight here; parts packed against them are not fuselage
        yy, xx = np.mgrid[0:1024, 0:1024]
        A[(xx >= 300) & (yy < 768) & (yy > 400) & (yy > 698 - 0.17 * (xx - 300) + 2)] = False
        A[(xx >= 300) & (yy < 400) & (yy < 85 + 0.19 * (xx - 300) - 2)] = False
    if i == 0:
        A[:40] = False; A[728:768, :700] = False
    out[f'A{i}'] = A; out[f'B{i}'] = B
    Image.fromarray((A * 120 + B * 255).astype(np.uint8)).save(f'fenix_mask_{i}.png')
np.savez_compressed('fenix_masks.npz', **out)
