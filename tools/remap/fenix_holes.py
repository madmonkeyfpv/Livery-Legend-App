# Where Fenix's side panels are cut away (the wing-root fairing, gear pieces on the tail cone) or end, and the
# loose pieces packed beside them: measured once on the BA Landor sheets, whose side panels are navy there, so
# anything light is not skin. Writes fenix_holes.npy (3 x 1024 x 1024, one per FUSE sheet) for remap_fenix.py.
#   python fenix_holes.py      (run where fenix/A320_FUSE_<k>_ALBD.4096.npy are)
import numpy as np
from scipy import ndimage as nd
holes = []
for k in (1, 2, 3):
    S = np.asarray(np.load(f'fenix/A320_FUSE_{k}_ALBD.4096.npy', mmap_mode='r')[::4, ::4, :3]).astype(int)
    navy = np.abs(S - np.array([21, 27, 43])).max(2) < 30
    red = (S[..., 0] > 120) & (S[..., 1] < 80) & (S[..., 2] < 80)
    light = ~navy & ~red
    # beyond the cheatline (side panels' lower edges) and below the belly piece
    reg = np.zeros(light.shape, bool); reg[:150] = True; reg[636:790] = True; reg[985:] = True
    lab, n = nd.label(light & reg)
    area = nd.sum(np.ones_like(lab), lab, np.arange(1, n + 1))
    h = np.isin(lab, 1 + np.nonzero(area > 600)[0])
    # smaller loose pieces next to the panels: the riveted seal strips along the top of the wing-root fairing
    # (a thin light bar across the navy), the pieces packed at the end of the first sheet and under the belly
    # piece. Lettering in these rows (the registration, small stencils) is left alone.
    box = {1: [(87, 114, 995, 1024), (675, 701, 995, 1024)],
           2: [(81, 101, 450, 525), (688, 707, 450, 525), (23, 33, 655, 710), (1000, 1024, 218, 264)],
           3: []}[k]
    for r0, r1, c0, c1 in box:
        sub = np.zeros_like(h); sub[r0:r1, c0:c1] = True
        h |= np.isin(lab, np.unique(lab[sub & (lab > 0)]))
    if k == 1:
        # the light wedges between the crown strip and the cockpit side pieces, forward of the door
        L = S.mean(2); sat = S.max(2) - S.min(2)
        w = np.zeros_like(h); w[250:520, 255:445] = True
        wl, wn = nd.label(w & (L >= 205) & (sat < 25))
        wa = nd.sum(np.ones_like(wl), wl, np.arange(1, wn + 1))
        h |= np.isin(wl, 1 + np.nonzero(wa > 20)[0])
    holes.append(nd.binary_dilation(h, iterations=2))
np.save('fenix_holes.npy', np.stack(holes))
