# Decode each livery's three fuselage sheets to src/<registration>/<sheet>.4096.npy (for the per-livery nose choice)
import sys, os, numpy as np
import direct
for pkg in sys.argv[1:]:
    for d, tex, cfg in direct.liveries(pkg):
        reg = direct.meta_of(cfg, d)['registration']
        out = os.path.join('src', reg); os.makedirs(out, exist_ok=True)
        for n in ('A320_FUSE_1_ALBD', 'A320_FUSE_2_ALBD', 'A320_FUSE_3_ALBD'):
            np.save(os.path.join(out, n + '.4096.npy'), direct.decode(tex[n]))
        print(reg)
