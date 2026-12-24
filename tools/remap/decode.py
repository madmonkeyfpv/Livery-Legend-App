import sys, os, glob
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
for src in sys.argv[2:]:
    for f in glob.glob(os.path.join(src, '*')):
        if not f.lower().endswith('.dds'): continue
        name = os.path.basename(f).upper().replace('.PNG.DDS', '').replace('.DDS', '')
        try:
            im = Image.open(f); im.load()
        except Exception as e:
            print('FAIL', name, e); continue
        print(name, im.size, im.mode)
        im.save(os.path.join(out, name + '.png'))
        im.convert('RGB').resize((1024, int(1024 * im.size[1] / im.size[0]))).save(os.path.join(out, name + '.1k.png'))
