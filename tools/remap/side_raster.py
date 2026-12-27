# Orthographic side view of NVAN's fuselage: for each point (metres aft of the nose tip, metres up)
# the fuselage sheet's (u, v) that shows there, seen from the left and from the right.
# Used only here, to measure how level lines run on the sheet; the model is not copied anywhere.
import sys, numpy as np, gltf_load

MSFS = 'F:/Program Files/Microsoft Flight Simulator/2024/Community/nvan-aircraft-a320ceo/SimObjects/Airplanes/nvan-a320ceo/'
NOSE_Z = 15.74
RES = 0.01                        # metres per cell
Y0, Y1 = -2.0, 3.2                # model heights covered
L = 37.6

def raster(side):
    parts = [p for p in gltf_load.load(MSFS + 'common/model/x0_nvan_a320_airframe.gltf') if p[0] == 'a320_fuselage']
    W, H = int(L / RES) + 1, int((Y1 - Y0) / RES) + 1
    depth = np.full((H, W), -np.inf); U = np.full((H, W), np.nan); V = np.full((H, W), np.nan)
    sgn = 1 if side == 'left' else -1          # the left (port) side is +x
    for mat, name, P, N, UV, tri in parts:
        sx = (NOSE_Z - P[:, 2]) / RES; sy = (P[:, 1] - Y0) / RES; dz = sgn * P[:, 0]
        for a, b, c in tri:
            xs = sx[[a, b, c]]; ys = sy[[a, b, c]]
            x0, x1 = max(0, int(np.floor(xs.min()))), min(W - 1, int(np.ceil(xs.max())))
            y0, y1 = max(0, int(np.floor(ys.min()))), min(H - 1, int(np.ceil(ys.max())))
            if x1 < x0 or y1 < y0: continue
            d = (ys[1] - ys[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (ys[0] - ys[2])
            if abs(d) < 1e-12: continue
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            l0 = ((ys[1] - ys[2]) * (gx - xs[2]) + (xs[2] - xs[1]) * (gy - ys[2])) / d
            l1 = ((ys[2] - ys[0]) * (gx - xs[2]) + (xs[0] - xs[2]) * (gy - ys[2])) / d
            l2 = 1 - l0 - l1
            m = (l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6)
            if not m.any(): continue
            z = l0 * dz[a] + l1 * dz[b] + l2 * dz[c]
            m &= z > depth[gy, gx]
            if not m.any(): continue
            px, py = gx[m], gy[m]
            depth[py, px] = z[m]
            U[py, px] = l0[m] * UV[a, 0] + l1[m] * UV[b, 0] + l2[m] * UV[c, 0]
            V[py, px] = l0[m] * UV[a, 1] + l1[m] * UV[b, 1] + l2[m] * UV[c, 1]
    return U, V, depth

if __name__ == '__main__':
    for side in ('left', 'right'):
        U, V, D = raster(side)
        np.savez_compressed(f'side_{side}.npz', U=U, V=V, D=D)
        print(side, 'covered', np.isfinite(U).mean())
