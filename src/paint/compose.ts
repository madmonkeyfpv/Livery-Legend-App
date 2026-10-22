/**
 * Grow painted texels into uncovered neighbours (UV gutters), so filtering in
 * the sim doesn't pull unpainted base colour into island edges.
 */
export function dilate(layer: Uint8ClampedArray, mask: Uint8Array, w: number, h: number, iterations: number): void {
  let cur = mask.slice();
  for (let it = 0; it < iterations; it++) {
    const next = cur.slice();
    let changed = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (cur[i]) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (let k = 0; k < 4; k++) {
          const nx = x + (k === 0 ? -1 : k === 1 ? 1 : 0);
          const ny = y + (k === 2 ? -1 : k === 3 ? 1 : 0);
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!cur[j]) continue;
          r += layer[j * 4];
          g += layer[j * 4 + 1];
          b += layer[j * 4 + 2];
          n++;
        }
        if (n) {
          layer[i * 4] = r / n;
          layer[i * 4 + 1] = g / n;
          layer[i * 4 + 2] = b / n;
          next[i] = 1;
          changed = true;
        }
      }
    }
    cur = next;
    if (!changed) break;
  }
}

/** Mean HSV-style saturation of an RGBA image (sampled). */
export function meanSaturation(rgba: Uint8ClampedArray): number {
  let sum = 0, n = 0;
  const step = Math.max(4, Math.floor(rgba.length / 4 / 50000) * 4);
  for (let i = 0; i < rgba.length; i += step) {
    const mx = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
    const mn = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
    sum += mx ? (mx - mn) / mx : 0;
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * Multiply the paint layer over the base sheet, once. The base keeps its
 * baked panel lines, doors and AO; colours never compound because the layer
 * is painted flat and applied in a single pass. With `desaturate`, an already
 * coloured base is first reduced to its luminance.
 */
export function multiplyOnto(base: Uint8ClampedArray, layer: Uint8ClampedArray, desaturate: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(base.length);
  for (let i = 0; i < base.length; i += 4) {
    let r = base[i], g = base[i + 1], b = base[i + 2];
    if (desaturate) r = g = b = 0.299 * r + 0.587 * g + 0.114 * b;
    out[i] = (r * layer[i]) / 255;
    out[i + 1] = (g * layer[i + 1]) / 255;
    out[i + 2] = (b * layer[i + 2]) / 255;
    out[i + 3] = base[i + 3];
  }
  return out;
}
