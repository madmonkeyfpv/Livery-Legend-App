export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function createCanvas(w: number, h: number): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Ctx2D } {
  const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round(h));
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) return { canvas, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true })! };
}

/** An RGBA raster plus the affine map from art units to pixels. */
export interface ArtImage {
  w: number;
  h: number;
  data: Uint8ClampedArray;
  /** px = (u - u0) * ppm, py = (v1 - v) * ppm (or (v - v0) * ppm when `flipV` is false). */
  ppm: number;
  u0: number;
  v0: number;
  v1: number;
  flipV: boolean;
}

/** Bilinear sample at art coordinates (u, v); writes RGBA (0..255) to out. */
export function sampleArt(a: ArtImage, u: number, v: number, out: Float32Array): void {
  let x = (u - a.u0) * a.ppm - 0.5;
  let y = (a.flipV ? a.v1 - v : v - a.v0) * a.ppm - 0.5;
  x = Math.max(0, Math.min(a.w - 1.001, x));
  y = Math.max(0, Math.min(a.h - 1.001, y));
  const x0 = x | 0, y0 = y | 0;
  const fx = x - x0, fy = y - y0;
  const i00 = (y0 * a.w + x0) * 4, i10 = i00 + 4, i01 = i00 + a.w * 4, i11 = i01 + 4;
  const d = a.data;
  for (let c = 0; c < 4; c++) {
    const top = d[i00 + c] + (d[i10 + c] - d[i00 + c]) * fx;
    const bot = d[i01 + c] + (d[i11 + c] - d[i01 + c]) * fx;
    out[c] = top + (bot - top) * fy;
  }
}
