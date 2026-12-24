"""Writes the SVGs for the lettering (names, codes, serial) and renders them with render.cjs."""
import subprocess, os
D = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'art') + '/'
NAMES = {'mae': 'Midnight Mae', 'ruby': "Ruby's Revenge", 'lil': 'Lucky Lil', 'peggy': 'Pistol Peggy'}

def name_svg(text, W=2400, H=520):
    # script name in the nose-art manner: cream letters, dark red outline, yellow drop shadow
    t = text.replace("'", '&#8217;')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}">'
            f'<g font-family="Lobster" font-size="300" text-anchor="middle">'
            f'<text x="{W/2+14}" y="{H*0.68+14}" fill="#d8a52e" stroke="#d8a52e" stroke-width="22" stroke-linejoin="round">{t}</text>'
            f'<text x="{W/2}" y="{H*0.68}" fill="#f3ead2" stroke="#5c0d14" stroke-width="22" stroke-linejoin="round">{t}</text>'
            f'<text x="{W/2}" y="{H*0.68}" fill="#f3ead2">{t}</text></g></svg>')

def code_svg(text, W, H=700, colour='#8e3a34'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}"><text x="{W/2}" y="{H*0.86}" font-family="RobotoC" '
            f'font-weight="700" font-size="{H}" text-anchor="middle" fill="{colour}">{text}</text></svg>')

jobs = []
def add(key, svg, W, H):
    p = os.path.join(D, f'_t_{key}.svg'); open(p, 'w').write(svg)
    jobs.extend([p, OUT + f'txt-{key}.png', str(W), str(H)])

for k, v in NAMES.items():
    add('name-' + k, name_svg(v), 2400, 520)
add('code-RJ', code_svg('RJ', 1200), 1200, 700)
add('code-L', code_svg('L', 700), 700, 700)
add('serial', code_svg('QZ717', 1800, 400), 1800, 400)
subprocess.run(['node', os.path.join(D, 'render.cjs')] + jobs, check=True, cwd=D)
