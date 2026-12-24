// PNG decode and encode, exact to the byte (no colour management), for browsers and Node 18+.
// Decoding handles every non-interlaced PNG (grey, RGB, palette, with alpha, 1-16 bit).
// Interlaced files throw Unsupported so callers can fall back to the browser's decoder.

import { crc32 } from './crc32.js';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

export class Unsupported extends Error {}

export async function inflate(bytes, format = 'deflate') {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function deflate(bytes, format = 'deflate') {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function isPNG(b) {
  return b.length > 8 && SIG.every((v, i) => b[i] === v);
}

/** Reads width/height/colour type without decoding. */
export function pngInfo(b) {
  if (!isPNG(b)) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20), depth: b[24], colorType: b[25], interlace: b[28] };
}

/**
 * Decode to { width, height, channels, data } with 8-bit samples.
 * channels: 1 grey, 2 grey+alpha, 3 RGB, 4 RGBA. Palette images become RGB or RGBA.
 */
export async function decodePNG(b) {
  if (!isPNG(b)) throw new Error('Not a PNG file');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pos = 8, width = 0, height = 0, depth = 0, ct = 0, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  let idatLen = 0;
  while (pos + 8 <= b.length) {
    const len = dv.getUint32(pos);
    const type = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
    const data = b.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(pos + 8); height = dv.getUint32(pos + 12);
      depth = data[8]; ct = data[9]; interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') { idat.push(data); idatLen += len; }
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!width || !height) throw new Error('PNG has no header');
  if (interlace) throw new Unsupported('interlaced PNG');
  const z = new Uint8Array(idatLen);
  let o = 0;
  for (const d of idat) { z.set(d, o); o += d.length; }
  const raw = await inflate(z, 'deflate');
  const samples = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  if (!samples) throw new Error('Bad PNG colour type ' + ct);
  const bpp = Math.max(1, (samples * depth) >> 3); // bytes per pixel for filtering
  const stride = Math.ceil((width * samples * depth) / 8);
  if (raw.length < (stride + 1) * height) throw new Error('PNG data is truncated');
  unfilter(raw, stride, height, bpp);

  // Convert to 8-bit samples.
  const outCh = ct === 3 ? (trns ? 4 : 3) : samples + (trns && (ct === 0 || ct === 2) ? 1 : 0);
  const out = new Uint8Array(width * height * outCh);
  const maxv = (1 << depth) - 1;
  for (let y = 0; y < height; y++) {
    const row = 1 + y * (stride + 1);
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * outCh;
      if (ct === 3) {
        const i = readSample(raw, row, x, depth);
        out[dst] = palette[i * 3]; out[dst + 1] = palette[i * 3 + 1]; out[dst + 2] = palette[i * 3 + 2];
        if (outCh === 4) out[dst + 3] = i < trns.length ? trns[i] : 255;
        continue;
      }
      if (depth === 8) {
        const src = row + x * samples;
        for (let c = 0; c < samples; c++) out[dst + c] = raw[src + c];
      } else if (depth === 16) {
        const src = row + x * samples * 2;
        for (let c = 0; c < samples; c++) out[dst + c] = raw[src + c * 2];
      } else {
        out[dst] = Math.round((readSample(raw, row, x, depth) * 255) / maxv);
      }
      if (outCh > samples) {
        // tRNS colour key on grey or RGB
        let match = true;
        for (let c = 0; c < samples; c++) {
          const key = (trns[c * 2] << 8) | trns[c * 2 + 1];
          const v = depth === 16 ? (raw[row + x * samples * 2 + c * 2] << 8) | raw[row + x * samples * 2 + c * 2 + 1]
            : depth === 8 ? raw[row + x * samples + c] : readSample(raw, row, x, depth);
          if (v !== key) { match = false; break; }
        }
        out[dst + samples] = match ? 0 : 255;
      }
    }
  }
  return { width, height, channels: outCh, data: out };
}

function readSample(raw, row, x, depth) {
  if (depth === 8) return raw[row + x];
  const bit = x * depth;
  const byte = raw[row + (bit >> 3)];
  return (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

function unfilter(raw, stride, height, bpp) {
  for (let y = 0; y < height; y++) {
    const r = y * (stride + 1);
    const f = raw[r];
    const cur = r + 1, prev = r + 1 - (stride + 1);
    if (f === 0) continue;
    if (f === 1) { for (let i = bpp; i < stride; i++) raw[cur + i] = (raw[cur + i] + raw[cur + i - bpp]) & 255; }
    else if (f === 2) { if (y) for (let i = 0; i < stride; i++) raw[cur + i] = (raw[cur + i] + raw[prev + i]) & 255; }
    else if (f === 3) {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? raw[cur + i - bpp] : 0, b = y ? raw[prev + i] : 0;
        raw[cur + i] = (raw[cur + i] + ((a + b) >> 1)) & 255;
      }
    } else if (f === 4) {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? raw[cur + i - bpp] : 0, b = y ? raw[prev + i] : 0, c = y && i >= bpp ? raw[prev + i - bpp] : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        raw[cur + i] = (raw[cur + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
    } else throw new Error('Bad PNG filter ' + f);
  }
}

/** Expand any decoded image to RGBA (new buffer). */
export function toRGBA(img) {
  const { width, height, channels, data } = img;
  if (channels === 4) return { width, height, channels: 4, data };
  const n = width * height, out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const s = i * channels, d = i * 4;
    if (channels >= 3) { out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = 255; }
    else { out[d] = out[d + 1] = out[d + 2] = data[s]; out[d + 3] = channels === 2 ? data[s + 1] : 255; }
  }
  return { width, height, channels: 4, data: out };
}

/**
 * Encode 8-bit grey (1), grey+alpha (2), RGB (3) or RGBA (4) samples as a PNG.
 * Each row gets the filter with the smallest sum of absolute values, as libpng does.
 */
export async function encodePNG({ width, height, channels, data }) {
  const ct = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
  const stride = width * channels, bpp = channels;
  const raw = new Uint8Array((stride + 1) * height);
  const cand = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const cur = y * stride, prev = cur - stride;
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const c = cand[f];
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const x = data[cur + i];
        const a = i >= bpp ? data[cur + i - bpp] : 0, b = y ? data[prev + i] : 0;
        let v;
        if (f === 0) v = x;
        else if (f === 1) v = x - a;
        else if (f === 2) v = x - b;
        else if (f === 3) v = x - ((a + b) >> 1);
        else {
          const cc = y && i >= bpp ? data[prev + i - bpp] : 0;
          const p = a + b - cc, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - cc);
          v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : cc);
        }
        v &= 255;
        c[i] = v;
        sum += v < 128 ? v : 256 - v;
        if (sum >= bestSum) break;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
      if (f === 0 && sum === 0) break;
    }
    // recompute the winning filter fully (the loop may have stopped early)
    const c = cand[best];
    for (let i = 0; i < stride; i++) {
      const x = data[cur + i];
      const a = i >= bpp ? data[cur + i - bpp] : 0, b = y ? data[prev + i] : 0;
      let v;
      if (best === 0) v = x;
      else if (best === 1) v = x - a;
      else if (best === 2) v = x - b;
      else if (best === 3) v = x - ((a + b) >> 1);
      else {
        const cc = y && i >= bpp ? data[prev + i - bpp] : 0;
        const p = a + b - cc, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - cc);
        v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : cc);
      }
      c[i] = v & 255;
    }
    const r = y * (stride + 1);
    raw[r] = best;
    raw.set(c, r + 1);
  }
  const z = await deflate(raw, 'deflate');
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = ct; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return concat([new Uint8Array(SIG), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))]);
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
