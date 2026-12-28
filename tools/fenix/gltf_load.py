# Minimal glTF loader for NVAN's MSFS models: world-space triangles per material, with UVs and node names.
import json, os, numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

def quat_to_mat(q):
    x, y, z, w = q
    return np.array([[1 - 2*(y*y + z*z), 2*(x*y - z*w), 2*(x*z + y*w)],
                     [2*(x*y + z*w), 1 - 2*(x*x + z*z), 2*(y*z - x*w)],
                     [2*(x*z - y*w), 2*(y*z + x*w), 1 - 2*(x*x + y*y)]])

def node_matrix(n):
    if 'matrix' in n: return np.array(n['matrix'], float).reshape(4, 4).T
    M = np.eye(4)
    S = np.diag(n.get('scale', [1, 1, 1]))
    R = quat_to_mat(n.get('rotation', [0, 0, 0, 1]))
    M[:3, :3] = R @ S
    M[:3, 3] = n.get('translation', [0, 0, 0])
    return M

def load(path, uv_mode='auto'):
    g = json.load(open(path))
    base = os.path.dirname(path)
    bufs = [open(os.path.join(base, b['uri']), 'rb').read() for b in g['buffers']]
    def acc(i, as_half=False):
        a = g['accessors'][i]; bv = g['bufferViews'][a['bufferView']]
        dt = CT[a['componentType']]; n = NC[a['type']]
        if as_half and dt == np.int16: dt = np.float16
        off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        stride = bv.get('byteStride', 0)
        isz = np.dtype(dt).itemsize
        raw = bufs[bv['buffer']]
        if stride and stride != isz * n:
            arr = np.ndarray((a['count'], n), dt, raw, off, (stride, isz)).copy()
        else:
            arr = np.frombuffer(raw, dt, a['count'] * n, off).reshape(a['count'], n).copy()
        if a.get('normalized') and dt in (np.int8, np.int16, np.uint8, np.uint16):
            arr = arr.astype(np.float32) / np.iinfo(dt).max
        return arr.astype(np.float64) if arr.dtype != np.float64 else arr
    # world matrices
    parent = {}
    for i, n in enumerate(g['nodes']):
        for c in n.get('children', []): parent[c] = i
    world = {}
    def W(i):
        if i not in world:
            M = node_matrix(g['nodes'][i])
            world[i] = (W(parent[i]) @ M) if i in parent else M
        return world[i]
    mats = [m.get('name', str(k)) for k, m in enumerate(g['materials'])]
    out = []  # (material, nodeName, P (n,3), N (n,3), UV (n,2), tri (m,3))
    for i, n in enumerate(g['nodes']):
        if 'mesh' not in n: continue
        M = W(i)
        for p in g['meshes'][n['mesh']]['primitives']:
            at = p['attributes']
            P = acc(at['POSITION'])
            P = (np.c_[P, np.ones(len(P))] @ M.T)[:, :3]
            Nr = acc(at['NORMAL']) if 'NORMAL' in at else np.zeros_like(P)
            Nr = Nr[:, :3] @ M[:3, :3].T
            uva = g['accessors'][at['TEXCOORD_0']]
            if uva['componentType'] == 5122 and not uva.get('normalized'):
                UV = acc(at['TEXCOORD_0'], as_half=True)
            else:
                UV = acc(at['TEXCOORD_0'])
            idx = acc(p['indices']).astype(np.int64).reshape(-1, 3) if 'indices' in p else np.arange(len(P)).reshape(-1, 3)
            out.append((mats[p['material']] if 'material' in p else None, n.get('name', ''), P, Nr, UV, idx))
    return out
