import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createKit } from '../app/js/kit.js';
import { decodePNG, toRGBA } from '../app/js/png.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KIT_ASSETS = path.join(ROOT, 'app', 'kit');
// The official paint kit checkout (for its example livery); set KIT_DIR to override.
export const KIT_DIR = process.env.KIT_DIR || path.join(ROOT, '.kit', 'a320-professional-paint-kit');

export const haveAssets = existsSync(path.join(KIT_ASSETS, 'index.json'));
export const haveKit = existsSync(path.join(KIT_DIR, 'example'));

export function nodeKit() {
  return createKit(async (name) => new Uint8Array(readFileSync(path.join(KIT_ASSETS, name))));
}

export async function loadPNG(file) {
  return toRGBA(await decodePNG(new Uint8Array(readFileSync(file))));
}

export function exampleFile(sheet) {
  return path.join(KIT_DIR, 'example', 'ACME Airlines', sheet + '.png');
}

/** Composites the kit's guide layers over an RGBA image, as if they had been left visible. */
export async function withGuides(img, sheet, kit) {
  const idx = await kit.index();
  const out = new Uint8Array(img.data);
  const n = img.width * img.height;
  const gs = await kit.layer(sheet, 'g-shading'), gk = await kit.layer(sheet, 'g-keep');
  const go = await kit.layer(sheet, 'g-outlines'), gn = await kit.layer(sheet, 'g-names');
  const over = (i, r, g, b, a) => {
    if (!a) return;
    const t = a / 255;
    out[i * 4] = Math.round(r * t + out[i * 4] * (1 - t));
    out[i * 4 + 1] = Math.round(g * t + out[i * 4 + 1] * (1 - t));
    out[i * 4 + 2] = Math.round(b * t + out[i * 4 + 2] * (1 - t));
  };
  for (let i = 0; i < n; i++) {
    over(i, 0, 0, 0, gs.data[i]);
    const k = gk.data[i];
    if (k) { const c = k === 1 ? idx.keepRed : idx.keepGrey; over(i, c[0], c[1], c[2], c[3]); }
    over(i, go.data[i * 4], go.data[i * 4 + 1], go.data[i * 4 + 2], go.data[i * 4 + 3]);
    over(i, gn.data[i * 4], gn.data[i * 4 + 1], gn.data[i * 4 + 2], gn.data[i * 4 + 3]);
  }
  return { ...img, data: out };
}

export function diffStats(rgb, img) {
  // rgb: 3-channel result, img: RGBA reference
  const n = img.width * img.height;
  let sum = 0, big = 0;
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(rgb[i * 3 + c] - img.data[i * 4 + c]));
    sum += d;
    if (d > 24) big++;
  }
  return { mean: sum / n, bigFraction: big / n };
}
