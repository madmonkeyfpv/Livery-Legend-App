import type { DecodedImage } from '../dds/dds';
import type { Sheet } from './classify';
import type { Design } from './design';
import type { SideFrame } from './frame';
import type { ArtSet } from './art';
import { rasterizeSheet, type Surface } from './raster';
import { newPaintTarget, paintSurface } from './painter';
import { dilate, meanSaturation, multiplyOnto } from './compose';
import { applyWatermark } from './watermark';
import { DEMO_MODE } from '../config';

export type BaseMode = 'auto' | 'multiply' | 'desaturate';

export interface PaintJob {
  frame: SideFrame;
  design: Design;
  art: ArtSet;
  baseMode: BaseMode;
}

function shouldDesaturate(base: DecodedImage, mode: BaseMode): boolean {
  return mode === 'desaturate' || (mode === 'auto' && meanSaturation(base.data) > 0.18);
}

/**
 * Final stage shared by every output: watermark in demo mode. Kept as the
 * single exit point so no export or preview path can skip it.
 */
export function finalizePixels(rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  if (DEMO_MODE) applyWatermark(rgba, w, h);
  return rgba;
}

/** Full-resolution sheet for export, rasterised in strips to bound memory. */
export async function renderSheet(
  sheet: Sheet,
  base: DecodedImage,
  job: PaintJob,
  onProgress: (fraction: number) => Promise<void> | void = () => {},
): Promise<Uint8ClampedArray> {
  const { width: w, height: h } = base;
  const target = newPaintTarget(w, h);
  const stripRows = Math.max(16, Math.floor((1 << 20) / w));
  for (let y0 = 0; y0 < h; y0 += stripRows) {
    const rows = Math.min(stripRows, h - y0);
    const S = rasterizeSheet(sheet, job.frame, w, h, y0, rows);
    paintSurface(S, sheet, job.frame, job.design, job.art, target);
    await onProgress((y0 + rows) / h);
  }
  dilate(target.layer, target.mask, w, h, Math.max(2, Math.round(w / 512)));
  const out = multiplyOnto(base.data, target.layer, shouldDesaturate(base, job.baseMode));
  return finalizePixels(out, w, h);
}

/** Cached-surface repaint for the live preview. */
export function renderPreviewSheet(sheet: Sheet, surface: Surface, base: DecodedImage, job: PaintJob): Uint8ClampedArray {
  const target = newPaintTarget(surface.w, surface.h);
  paintSurface(surface, sheet, job.frame, job.design, job.art, target);
  dilate(target.layer, target.mask, surface.w, surface.h, 2);
  const out = multiplyOnto(base.data, target.layer, shouldDesaturate(base, job.baseMode));
  return finalizePixels(out, surface.w, surface.h);
}

export function previewSurface(sheet: Sheet, frame: SideFrame, base: DecodedImage): Surface {
  return rasterizeSheet(sheet, frame, base.width, base.height);
}
