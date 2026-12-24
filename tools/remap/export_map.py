# Writes a map built by the remap_*.py scripts (float .npy: source, u, v per texel; source < 0 = none)
# in the form the app reads: gzip of uint16 LE x 3 per texel (source + 1 or 0, u * 65535, v * 65535).
#   python export_map.py map_fenix_a320_fuselage_1024.npy ../../app/remap/fenix-a320/a320_fuselage.map.gz
import sys, gzip, numpy as np
m = np.load(sys.argv[1]); ok = m[..., 0] >= 0
out = np.zeros(m.shape, np.uint16); out[..., 0] = np.where(ok, m[..., 0] + 1, 0)
for c in (1, 2): out[..., c] = np.where(ok, np.round(np.clip(np.nan_to_num(m[..., c]), 0, 1) * 65535), 0)
open(sys.argv[2], 'wb').write(gzip.compress(out.astype('<u2').tobytes(), 9))
