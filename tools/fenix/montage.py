import sys
from PIL import Image
out, names = sys.argv[1], sys.argv[2:]
ims = [Image.open(n).convert('RGB').resize((800, 450)) for n in names]
cols = 2; rows = (len(ims) + 1) // 2
W = Image.new('RGB', (800 * cols, 450 * rows), 'white')
for i, im in enumerate(ims): W.paste(im, ((i % cols) * 800, (i // cols) * 450))
W.save(out)
