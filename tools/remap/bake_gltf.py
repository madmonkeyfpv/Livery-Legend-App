# Bake NVAN glTF geometry into the paint-kit UV space: per texel world position, normal and node id.
import sys, json, numpy as np, gltf_load

MSFS = 'F:/Program Files/Microsoft Flight Simulator/2024/Community/nvan-aircraft-a320ceo/SimObjects/Airplanes/nvan-a320ceo/'
SOURCES = {
    'a320_fuselage': (MSFS + 'common/model/x0_nvan_a320_airframe.gltf', 'a320_fuselage'),
    'a320_tail': (MSFS + 'common/model/x0_nvan_a320_airframe.gltf', 'a320_tail'),
    'a320_wings': (MSFS + 'common/model/x0_nvan_a320_airframe.gltf', 'a320_wings'),
    'a320_engines_cfm': (MSFS + 'attachments/nvan/engines_cfm/model/x0_nvan_a320_engines_cfm.gltf', None),
    'a320_engines_iae': (MSFS + 'attachments/nvan/engines_iae/model/x0_nvan_a320_engines_iae.gltf', None),
}
# main skins are drawn last so they win where small parts share their texels
LAST = ('fuselage', 'fin', 'ths', 'wing')

def raster(res, P, N, UV, tri, nid, pos, nrm, node, eps=0.0):
    U = UV[:, 0] * res - 0.5; V = UV[:, 1] * res - 0.5
    xs = U[tri]; ys = V[tri]
    for t in range(len(tri)):
        a, b, c = tri[t]
        x = xs[t]; y = ys[t]
        x0, x1 = int(max(0, np.floor(x.min()))), int(min(res - 1, np.ceil(x.max())))
        y0, y1 = int(max(0, np.floor(y.min()))), int(min(res - 1, np.ceil(y.max())))
        if x1 < x0 or y1 < y0: continue
        d = (y[1] - y[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (y[0] - y[2])
        if abs(d) < 1e-9: continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l0 = ((y[1] - y[2]) * (gx - x[2]) + (x[2] - x[1]) * (gy - y[2])) / d
        l1 = ((y[2] - y[0]) * (gx - x[2]) + (x[0] - x[2]) * (gy - y[2])) / d
        l2 = 1 - l0 - l1
        m = (l0 >= -eps) & (l1 >= -eps) & (l2 >= -eps)
        if not m.any(): continue
        gx, gy, l0, l1, l2 = gx[m], gy[m], l0[m], l1[m], l2[m]
        pos[gy, gx] = l0[:, None] * P[a] + l1[:, None] * P[b] + l2[:, None] * P[c]
        nrm[gy, gx] = l0[:, None] * N[a] + l1[:, None] * N[b] + l2[:, None] * N[c]
        node[gy, gx] = nid

def bake(sheet, res):
    path, mat = SOURCES[sheet]
    parts = [p for p in gltf_load.load(path) if mat is None or p[0] == mat]
    if mat is None:  # engines: keep the material used by most triangles
        from collections import Counter
        cnt = Counter()
        for p in parts: cnt[p[0]] += len(p[5])
        print(sheet, 'materials', cnt.most_common(6))
        best = [m for m, _ in cnt.most_common() if m and 'engine' in m.lower()] or [cnt.most_common(1)[0][0]]
        parts = [p for p in parts if p[0] == best[0]]
    parts.sort(key=lambda p: p[1].startswith(LAST))
    names = [p[1] for p in parts]
    pos = np.zeros((res, res, 3), np.float32); nrm = np.zeros((res, res, 3), np.float32)
    node = np.full((res, res), -1, np.int16)
    for i, (m, name, P, N, UV, tri) in enumerate(parts):
        raster(res, P, N, UV, tri, i, pos, nrm, node, 0.0)
    # second pass with a small tolerance fills the hairline gaps between triangles
    pos2 = pos.copy(); nrm2 = nrm.copy(); node2 = node.copy()
    for i, (m, name, P, N, UV, tri) in enumerate(parts):
        raster(res, P, N, UV, tri, i, pos2, nrm2, node2, 0.03)
    gap = node < 0
    pos[gap] = pos2[gap]; nrm[gap] = nrm2[gap]; node[gap] = node2[gap]
    np.savez_compressed(f'g_{sheet}_{res}.npz', pos=pos, nrm=nrm, node=node, names=np.array(names))
    print(sheet, 'coverage %.3f' % (node >= 0).mean(), 'parts', len(parts))

res = int(sys.argv[1])
for s in sys.argv[2:]:
    bake(s, res)
