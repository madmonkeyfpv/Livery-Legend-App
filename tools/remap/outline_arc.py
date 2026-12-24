# arc from the crown along each cross-section's outline (rebuilt from all surface points at that station)
import numpy as np
NOSE_Z = 15.74
def outline_s(P, allp, BIN=0.04, NA=720):
    allz = NOSE_Z - allp[:, 2]; Z = NOSE_Z - P[:, 2]
    ba = np.round(allz / BIN).astype(int); bp = np.round(Z / BIN).astype(int)
    out = np.full(len(P), np.nan); grid = np.linspace(0, np.pi, NA)
    for b in np.unique(bp):
        pi_ = np.nonzero(bp == b)[0]; ai = np.nonzero(np.abs(ba - b) <= 1)[0]
        if len(ai) < 40: continue
        A0 = allp[ai]; yc = 0.5 * (A0[:, 1].max() + A0[:, 1].min())
        for xs in (+1, -1):
            A = A0[np.sign(A0[:, 0]) == xs]; o = pi_[np.sign(P[pi_, 0]) == xs]
            if len(o) == 0 or len(A) < 20: continue
            th = lambda Q: np.arctan2(np.abs(Q[:, 0]), -(Q[:, 1] - yc))
            k = np.clip((th(A) / np.pi * (NA - 1)).round().astype(int), 0, NA - 1)
            sums = np.bincount(k, np.hypot(A[:, 0], A[:, 1] - yc), NA); cnt = np.bincount(k, None, NA)
            hv = cnt > 0
            if hv.sum() < 10: continue
            rg = np.interp(grid, grid[hv], sums[hv] / cnt[hv])
            rg = np.convolve(np.pad(rg, 3, mode='edge'), np.ones(7) / 7, mode='valid')
            x = rg * np.sin(grid); y = -rg * np.cos(grid)
            cum = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])
            # +x side is port (s > 0)
            out[o] = xs * (cum[-1] - np.interp(th(P[o]), grid, cum))
    return out
