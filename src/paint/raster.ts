// Rasterise a sheet's triangles in UV space, so every texel knows where it
// sits on the aircraft: side-view (s, Y), lateral x, normal and part class.

import type { Sheet } from './classify';
import { CLS } from './classify';
import { toSide, type SideFrame } from './frame';

export const F_COVERED = 1;
/** Texel is also used by a part more than 0.9 fuselage heights from the centreline. */
export const F_FAR = 2;

export interface Surface {
  w: number;
  h: number;
  /** First row and row count of this strip. */
  y0: number;
  rows: number;
  s: Float32Array;
  Y: Float32Array;
  x: Float32Array;
  nx: Int8Array;
  ny: Int8Array;
  cls: Uint8Array;
  flags: Uint8Array;
}

export function sheetClassOverride(sheet: Sheet): number | undefined {
  const o = sheet.override;
  return o && o !== 'skip' ? CLS[o] : undefined;
}

/**
 * Rasterise rows [y0, y0 + rows) of a w×h sheet. Texel centres inside a
 * triangle take its interpolated position; the last triangle drawn wins,
 * except that F_FAR accumulates from every triangle covering the texel.
 */
export function rasterizeSheet(sheet: Sheet, f: SideFrame, w: number, h: number, y0 = 0, rows = h): Surface {
  const n = w * rows;
  const S: Surface = {
    w,
    h,
    y0,
    rows,
    s: new Float32Array(n),
    Y: new Float32Array(n),
    x: new Float32Array(n),
    nx: new Int8Array(n),
    ny: new Int8Array(n),
    cls: new Uint8Array(n),
    flags: new Uint8Array(n),
  };
  const forced = sheetClassOverride(sheet);
  const { uv, pos, nrm } = sheet;
  const y1 = y0 + rows;
  for (let t = 0; t < sheet.tris; t++) {
    let u0 = uv[t * 6], v0 = uv[t * 6 + 1], u1 = uv[t * 6 + 2], v1 = uv[t * 6 + 3], u2 = uv[t * 6 + 4], v2 = uv[t * 6 + 5];
    // Wrap tiled UVs back into the unit square.
    const fu = Math.floor(Math.min(u0, u1, u2)), fv = Math.floor(Math.min(v0, v1, v2));
    u0 -= fu; u1 -= fu; u2 -= fu;
    v0 -= fv; v1 -= fv; v2 -= fv;
    const ax = u0 * w, ay = v0 * h, bx = u1 * w, by = v1 * h, cx = u2 * w, cy = v2 * h;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-12) continue;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 0.5));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx) - 0.5));
    const minY = Math.max(y0, Math.floor(Math.min(ay, by, cy) - 0.5));
    const maxY = Math.min(y1 - 1, Math.ceil(Math.max(ay, by, cy) - 0.5));
    if (minX > maxX || minY > maxY) continue;
    const cls = forced ?? sheet.cls[t];
    const far = sheet.far[t];
    const o = t * 9;
    const inv = 1 / area;
    for (let py = minY; py <= maxY; py++) {
      const yc = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const xc = px + 0.5;
        let w0 = ((bx - xc) * (cy - yc) - (by - yc) * (cx - xc)) * inv;
        let w1 = ((cx - xc) * (ay - yc) - (cy - yc) * (ax - xc)) * inv;
        let w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        w0 = Math.max(0, w0);
        w1 = Math.max(0, w1);
        w2 = Math.max(0, w2);
        const i = (py - y0) * w + px;
        if (far) S.flags[i] |= F_FAR;
        const X = w0 * pos[o] + w1 * pos[o + 3] + w2 * pos[o + 6];
        const Yw = w0 * pos[o + 1] + w1 * pos[o + 4] + w2 * pos[o + 7];
        const Z = w0 * pos[o + 2] + w1 * pos[o + 5] + w2 * pos[o + 8];
        const nX = w0 * nrm[o] + w1 * nrm[o + 3] + w2 * nrm[o + 6];
        const nY = w0 * nrm[o + 1] + w1 * nrm[o + 4] + w2 * nrm[o + 7];
        const nZ = w0 * nrm[o + 2] + w1 * nrm[o + 5] + w2 * nrm[o + 8];
        const nl = Math.hypot(nX, nY, nZ) || 1;
        const side = toSide(f, Yw, Z);
        S.s[i] = side.s;
        S.Y[i] = side.Y;
        S.x[i] = X;
        S.nx[i] = Math.round((nX / nl) * 127);
        S.ny[i] = Math.round((nY / nl) * 127);
        S.cls[i] = cls;
        S.flags[i] |= F_COVERED;
      }
    }
  }
  return S;
}
