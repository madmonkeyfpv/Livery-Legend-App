// Logo images. Pixels are kept in a registry keyed by LogoLayer.id so the
// design object stays plain JSON.

import { createCanvas } from './canvas';

export interface LogoImage {
  w: number;
  h: number;
  canvas: HTMLCanvasElement | OffscreenCanvas;
}

const registry = new Map<string, LogoImage>();

export const getLogo = (id: string) => registry.get(id);
export const setLogo = (id: string, img: LogoImage) => registry.set(id, img);
export const newLogoId = () => `logo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const MAX_DIM = 1024;

/**
 * Make an opaque image's background transparent: flood-fill from the border
 * through near-white pixels, so white inside the emblem is kept. Only runs
 * when the image has no transparency and its border is mostly light.
 * Returns whether anything was keyed out.
 */
export function keyOutBackground(d: Uint8ClampedArray, w: number, h: number, tolerance = 28): boolean {
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return false;
  const light = (i: number) => d[i * 4] > 255 - tolerance && d[i * 4 + 1] > 255 - tolerance && d[i * 4 + 2] > 255 - tolerance;
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
  if (border.filter(light).length < border.length * 0.6) return false;
  const seen = new Uint8Array(w * h);
  const stack = border.filter(light);
  for (const i of stack) seen[i] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    d[i * 4 + 3] = 0;
    const x = i % w, y = (i / w) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j >= 0 && !seen[j] && light(j)) {
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  // Soften the edge: partially transparent where a kept pixel touches the background.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i * 4 + 3]) continue;
      const nb = [x > 0 && i - 1, x < w - 1 && i + 1, y > 0 && i - w, y < h - 1 && i + w].filter((j): j is number => j !== false);
      if (nb.some((j) => d[j * 4 + 3] === 0) && light(i)) d[i * 4 + 3] = 128;
    }
  }
  return true;
}

/** Bounding box of pixels with alpha above a threshold, or null if empty. */
export function contentBounds(d: Uint8ClampedArray, w: number, h: number, minAlpha = 8): { x: number; y: number; w: number; h: number } | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] <= minAlpha) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

async function rasterize(blob: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  const isSvg = /svg/i.test(blob.type) || (await blob.slice(0, 512).text()).includes('<svg');
  if (!isSvg) return createImageBitmap(blob);
  // SVG: draw through an <img>; give size-less SVGs a sensible default.
  const url = URL.createObjectURL(new Blob([await blob.text()], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const nw = img.naturalWidth || MAX_DIM, nh = img.naturalHeight || MAX_DIM;
    const scale = MAX_DIM / Math.max(nw, nh);
    img.width = Math.round(nw * scale);
    img.height = Math.round(nh * scale);
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** Decode a logo image (PNG/JPEG/WebP/SVG...), key out a plain light background and trim it. */
export async function decodeLogo(blob: Blob): Promise<LogoImage> {
  const src = await rasterize(blob);
  const scale = Math.min(1, MAX_DIM / Math.max(src.width, src.height)) || 1;
  const w = Math.max(1, Math.round(src.width * scale)), h = Math.max(1, Math.round(src.height * scale));
  const { ctx } = createCanvas(w, h);
  ctx.drawImage(src, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  keyOutBackground(img.data, w, h);
  const b = contentBounds(img.data, w, h);
  if (!b) throw new Error('The image is empty after removing its background');
  ctx.putImageData(img, 0, 0);
  const out = createCanvas(b.w, b.h);
  out.ctx.drawImage(ctx.canvas, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
  return { w: b.w, h: b.h, canvas: out.canvas };
}
