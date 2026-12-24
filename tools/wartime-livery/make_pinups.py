import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from colorize import colorize, on_black
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'src') + '/'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'art') + '/'
os.makedirs(OUT, exist_ok=True)
BLONDE, BLONDE_S = (240, 204, 110), (196, 148, 60)
RED, RED_S = (196, 22, 44), (120, 10, 26)
BLACK, BLACK_S = (40, 38, 42), (20, 18, 20)
AUBURN, AUBURN_S = (150, 52, 30), (92, 28, 16)
BRUNETTE, BRUNETTE_S = (92, 58, 40), (52, 30, 20)
NAVY, NAVY_S = (38, 74, 150), (20, 40, 92)
HOLE = (None, None)

def ruby():
    seeds = [(282, 100, BLONDE, BLONDE_S), (159, 267, BLONDE, BLONDE_S), (340, 294, BLONDE, BLONDE_S), (190, 170, BLONDE, BLONDE_S),
             (310, 30, RED, RED_S), (280, 545, RED, RED_S), (406, 568, *HOLE), (158, 691, *HOLE), (379, 859, *HOLE)]
    solids = [(0, 400, 562, 680, BLACK, BLACK_S), (0, 680, 562, 900, RED, RED_S), (0, 0, 562, 80, BLACK, BLACK_S),
              (0, 1650, 562, 1800, RED, RED_S)]
    return colorize(R + '331836.png', close=25, seeds=seeds, solids=solids)

EMERALD, EMERALD_S = (20, 120, 76), (10, 70, 44)

def lil():      # 337496, sitting: auburn hair, navy suit (left engines)
    seeds = []
    solids = [(0, 0, 942, 470, AUBURN, AUBURN_S), (0, 470, 942, 1200, NAVY, NAVY_S), (0, 1250, 942, 1800, RED, RED_S)]
    return colorize(R + '337496.png', close=45, seeds=seeds, solids=solids, min_area=9000, solid_r=24)

def peggy():    # 337498, finger to her lips: blonde, red suit (right engines)
    seeds = [(230, 640, *HOLE), (366, 824, *HOLE), (219, 1450, *HOLE)]
    solids = [(0, 0, 812, 500, BLONDE, BLONDE_S), (250, 300, 340, 430, (244, 201, 166), (214, 150, 122)), (0, 500, 812, 1150, RED, RED_S), (0, 1250, 812, 1800, RED, RED_S)]
    return colorize(R + '337498.png', close=45, seeds=seeds, solids=solids, min_area=9000, solid_r=24)

def vera():     # 337497, kneeling: brunette, emerald suit (sharklets)
    solids = [(0, 0, 1305, 440, BRUNETTE, BRUNETTE_S), (0, 440, 1305, 1000, EMERALD, EMERALD_S), (0, 1000, 1305, 1400, BLACK, BLACK_S)]
    return colorize(R + '337497.png', close=45, solids=solids, min_area=9000, solid_r=24)

def mae():      # 58195, full colour already: add the cream outline
    import numpy as np
    from scipy import ndimage as nd
    from PIL import Image
    from colorize import disk, HALO
    a = np.array(Image.open(R + '58195.png').convert('RGBA')).astype(float)
    m = a[..., 3] > 100
    ring = nd.binary_dilation(m, disk(6)) & ~m
    a[ring, :3] = HALO
    a[..., 3] = np.maximum(a[..., 3], ring * 255)
    return Image.fromarray(a.astype(np.uint8), 'RGBA')

if __name__ == '__main__':
    for name in sys.argv[1:]:
        im = globals()[name]()
        im.save(OUT + name + '.png')
        on_black(im).save(OUT + name + '-view.png')
