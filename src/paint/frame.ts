// Side-view frame of the aircraft, derived from the model.
// MSFS axes: +Z forward (nose), +Y up, +X the aircraft's left.
//   s = distance aft of the nose (m)        L = s / length (0 nose .. 1 tail)
//   Y = 0 keel .. 1 crown, local to the fuselage cross-section at s;
//       above the crown Y = 1 + metres-above-crown / H (the fin sits above 1)
//   d = |x|, lateral distance from the centreline
// Art is drawn in "straightened" metres: (s, v = Y * H).

import type { Part } from '../msfs/assemble';

export interface FinInfo {
  vTop: number;
  leRoot: number;
  teRoot: number;
  leTop: number;
  teTop: number;
}

export interface SideFrame {
  zNose: number;
  length: number;
  /** Mid-fuselage height (m). */
  H: number;
  /** Mid-fuselage half width (m). */
  hw0: number;
  semispan: number;
  bins: number;
  keel: Float32Array;
  crown: Float32Array;
  halfWidth: Float32Array;
  fin: FinInfo | null;
  /** Art-space top (v) of the drawable region. */
  vMax: number;
  /** World y of the wing plane near the tips (for two-tone wingtips). */
  wingTipY: number;
}

function percentile(a: number[], p: number): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}

function fillAndSmooth(arr: Float32Array, valid: Uint8Array): void {
  const n = arr.length;
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (!valid[i]) continue;
    if (last < 0) for (let k = 0; k < i; k++) arr[k] = arr[i];
    else for (let k = last + 1; k < i; k++) arr[k] = arr[last] + ((arr[i] - arr[last]) * (k - last)) / (i - last);
    last = i;
  }
  if (last >= 0) for (let k = last + 1; k < n; k++) arr[k] = arr[last];
  const copy = Float32Array.from(arr);
  for (let i = 0; i < n; i++) {
    let sum = 0, c = 0;
    for (let k = Math.max(0, i - 1); k <= Math.min(n - 1, i + 1); k++) {
      sum += copy[k];
      c++;
    }
    arr[i] = sum / c;
  }
}

/** Sample every vertex of every part (capped for speed). */
function* vertices(parts: Part[], cap = 600_000): Generator<[number, number, number]> {
  let total = 0;
  for (const p of parts) total += p.positions.length / 3;
  const step = Math.max(1, Math.ceil(total / cap));
  for (const p of parts) {
    const pos = p.positions;
    for (let i = 0; i < pos.length; i += 3 * step) yield [pos[i], pos[i + 1], pos[i + 2]];
  }
}

export function buildFrame(parts: Part[], bins = 96): SideFrame {
  let zMax = -Infinity, zMin = Infinity, semispan = 0, yMin = Infinity, yMax = -Infinity;
  for (const [x, y, z] of vertices(parts)) {
    zMax = Math.max(zMax, z);
    zMin = Math.min(zMin, z);
    yMin = Math.min(yMin, y);
    yMax = Math.max(yMax, y);
    semispan = Math.max(semispan, Math.abs(x));
  }
  if (!Number.isFinite(zMax)) throw new Error('Model has no geometry');
  const length = Math.max(1e-3, zMax - zMin);
  const sOf = (z: number) => zMax - z;

  // Mid-fuselage cross-section from a slice ahead of the wing.
  const ds: number[] = [];
  for (const [x, , z] of vertices(parts)) {
    const L = sOf(z) / length;
    if (L > 0.15 && L < 0.3 && Math.abs(x) < 0.15 * semispan) ds.push(Math.abs(x));
  }
  const hw0 = ds.length ? Math.max(1e-3, percentile(ds, 0.95)) : 0.1 * semispan || 1;
  const ysMid: number[] = [];
  for (const [x, y, z] of vertices(parts)) {
    const L = sOf(z) / length;
    if (L > 0.15 && L < 0.3 && Math.abs(x) < 0.35 * hw0) ysMid.push(y);
  }
  const keel0 = ysMid.length ? percentile(ysMid, 0.02) : yMin;
  const crown0 = ysMid.length ? percentile(ysMid, 0.98) : yMax;
  const H = Math.max(1e-3, crown0 - keel0);
  const c0 = (keel0 + crown0) / 2;

  const keel = new Float32Array(bins).fill(Infinity);
  const crown = new Float32Array(bins).fill(-Infinity);
  const halfWidth = new Float32Array(bins);
  const vk = new Uint8Array(bins);
  const vw = new Uint8Array(bins);
  const binOf = (s: number) => Math.max(0, Math.min(bins - 1, Math.floor((s / length) * bins)));
  for (const [x, y, z] of vertices(parts)) {
    if (Math.abs(x) >= 0.35 * hw0 || Math.abs(y - c0) > 0.54 * H) continue;
    const b = binOf(sOf(z));
    keel[b] = Math.min(keel[b], y);
    crown[b] = Math.max(crown[b], y);
    vk[b] = 1;
  }
  fillAndSmooth(keel, vk);
  fillAndSmooth(crown, vk);
  for (let b = 0; b < bins; b++) {
    if (crown[b] - keel[b] < 0.05 * H) {
      const m = (crown[b] + keel[b]) / 2;
      keel[b] = m - 0.025 * H;
      crown[b] = m + 0.025 * H;
    }
  }
  for (const [x, y, z] of vertices(parts)) {
    const b = binOf(sOf(z));
    const mid = (keel[b] + crown[b]) / 2;
    if (Math.abs(x) < 1.3 * hw0 && Math.abs(y - mid) < 0.25 * (crown[b] - keel[b])) {
      halfWidth[b] = Math.max(halfWidth[b], Math.abs(x));
      vw[b] = 1;
    }
  }
  fillAndSmooth(halfWidth, vw);

  const frame: SideFrame = { zNose: zMax, length, H, hw0, semispan, bins, keel, crown, halfWidth, fin: null, vMax: 1.1 * H, wingTipY: c0 };

  // Fin: triangles that are thin, above the crown and in the rear half. All
  // their vertices count, so the root edge (at crown height) is included.
  const fin: [number, number][] = [];
  for (const p of parts) {
    const pos = p.positions, ix = p.indices;
    for (let t = 0; t < ix.length; t += 3) {
      let cx = 0, cy = 0, cz = 0;
      for (let k = 0; k < 3; k++) {
        cx += pos[ix[t + k] * 3] / 3;
        cy += pos[ix[t + k] * 3 + 1] / 3;
        cz += pos[ix[t + k] * 3 + 2] / 3;
      }
      const s = sOf(cz);
      if (s < 0.45 * length || Math.abs(cx) > 0.5 * hw0 || cy <= crownAt(frame, s) + 0.03 * H) continue;
      for (let k = 0; k < 3; k++) {
        const vi = ix[t + k] * 3;
        const vs = sOf(pos[vi + 2]);
        fin.push([vs, H + Math.max(0, pos[vi + 1] - crownAt(frame, vs))]);
      }
    }
  }
  if (fin.length >= 3) {
    const vTop = fin.reduce((m, f) => Math.max(m, f[1]), -Infinity);
    const span = vTop - H;
    const low = fin.filter((f) => f[1] < H + 0.25 * span).map((f) => f[0]);
    const high = fin.filter((f) => f[1] > H + 0.75 * span).map((f) => f[0]);
    const min = (a: number[]) => a.reduce((m, v) => Math.min(m, v), Infinity);
    const max = (a: number[]) => a.reduce((m, v) => Math.max(m, v), -Infinity);
    if (low.length && high.length && span > 0.2 * H) {
      frame.fin = { vTop, leRoot: min(low), teRoot: max(low), leTop: min(high), teTop: max(high) };
      frame.vMax = vTop + 0.05 * H;
    }
  }

  const tipYs: number[] = [];
  for (const [x, y] of vertices(parts)) {
    const d = Math.abs(x);
    if (d > 0.75 * semispan && d < 0.88 * semispan) tipYs.push(y);
  }
  frame.wingTipY = tipYs.length ? percentile(tipYs, 0.5) : c0;
  return frame;
}

function lerpBin(frame: SideFrame, arr: Float32Array, s: number): number {
  const f = Math.max(0, Math.min(frame.bins - 1, (s / frame.length) * frame.bins - 0.5));
  const i = Math.floor(f);
  const t = f - i;
  return i + 1 < frame.bins ? arr[i] * (1 - t) + arr[i + 1] * t : arr[i];
}

export const keelAt = (f: SideFrame, s: number) => lerpBin(f, f.keel, s);
export const crownAt = (f: SideFrame, s: number) => lerpBin(f, f.crown, s);
export const halfWidthAt = (f: SideFrame, s: number) => lerpBin(f, f.halfWidth, s);

/** World (y, z) -> side-view (s, Y). */
export function toSide(f: SideFrame, y: number, z: number): { s: number; Y: number } {
  const s = f.zNose - z;
  const k = keelAt(f, s), c = crownAt(f, s);
  const Y = y <= c ? (y - k) / (c - k) : 1 + (y - c) / f.H;
  return { s, Y };
}

/** Side-view (s, Y) -> world y. */
export function worldY(f: SideFrame, s: number, Y: number): number {
  const k = keelAt(f, s), c = crownAt(f, s);
  return Y <= 1 ? k + Y * (c - k) : c + (Y - 1) * f.H;
}
