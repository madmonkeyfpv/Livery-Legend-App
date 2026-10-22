// Demo watermark: tiled, semi-transparent diagonal "DEMO" text baked into the
// pixels. It is the last stage of every texture, thumbnail and preview render
// and has no switch to turn it off.

import { createCanvas, type Ctx2D } from './canvas';

export const WATERMARK_TEXT = 'DEMO';

/** Draw the watermark over a 2D context of size w×h. `strength` scales its opacity. */
export function drawWatermark(ctx: Ctx2D, w: number, h: number, strength = 1): void {
  const size = Math.max(14, Math.round(Math.min(w, h) / 9));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-Math.PI / 6);
  ctx.font = `900 ${size}px "Arial Black", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(1, size / 14);
  const stepX = size * 4.2, stepY = size * 2.4;
  const R = Math.hypot(w, h);
  let row = 0;
  for (let y = -R; y <= R; y += stepY, row++) {
    for (let x = -R + (row % 2) * (stepX / 2); x <= R; x += stepX) {
      ctx.fillStyle = `rgba(30, 30, 30, ${0.28 * strength})`;
      ctx.fillText(WATERMARK_TEXT, x, y);
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.3 * strength})`;
      ctx.strokeText(WATERMARK_TEXT, x, y);
    }
  }
  ctx.restore();
}

/** Bake the watermark into an RGBA buffer in place. */
export function applyWatermark(rgba: Uint8ClampedArray, w: number, h: number): void {
  const { ctx } = createCanvas(w, h);
  drawWatermark(ctx, w, h);
  const wm = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = wm[i + 3] / 255;
    if (!a) continue;
    rgba[i] = rgba[i] * (1 - a) + wm[i] * a;
    rgba[i + 1] = rgba[i + 1] * (1 - a) + wm[i + 1] * a;
    rgba[i + 2] = rgba[i + 2] * (1 - a) + wm[i + 2] * a;
  }
}
