// DDS reading and writing.
// Input: BC1/DXT1, BC2/DXT3, BC3/DXT5, 32-bit RGBA/BGRA (legacy masks or DX10).
// BC7 and other formats decode to flat grey. Output: single-level BC1 with no
// mip chain (a full chain showed MSFS's missing-texture checkerboard).

export type DdsFormat = 'BC1' | 'BC2' | 'BC3' | 'BC7' | 'RGBA32' | 'UNKNOWN';

export interface DdsInfo {
  width: number;
  height: number;
  mipCount: number;
  format: DdsFormat;
  dataOffset: number;
  /** Channel masks for uncompressed 32-bit data. */
  masks?: [number, number, number, number];
}

const fourCC = (s: string) => s.charCodeAt(0) | (s.charCodeAt(1) << 8) | (s.charCodeAt(2) << 16) | (s.charCodeAt(3) << 24);

export function readDdsInfo(buf: Uint8Array): DdsInfo {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 128 || dv.getUint32(0, true) !== fourCC('DDS ')) throw new Error('Not a DDS file');
  const height = dv.getUint32(12, true);
  const width = dv.getUint32(16, true);
  const mipCount = Math.max(1, dv.getUint32(28, true));
  const pfFlags = dv.getUint32(80, true);
  const cc = dv.getUint32(84, true);
  const bits = dv.getUint32(88, true);
  let format: DdsFormat = 'UNKNOWN';
  let dataOffset = 128;
  let masks: DdsInfo['masks'];
  if (pfFlags & 0x4) {
    if (cc === fourCC('DXT1')) format = 'BC1';
    else if (cc === fourCC('DXT2') || cc === fourCC('DXT3')) format = 'BC2';
    else if (cc === fourCC('DXT4') || cc === fourCC('DXT5')) format = 'BC3';
    else if (cc === fourCC('DX10')) {
      dataOffset = 148;
      const dxgi = dv.getUint32(128, true);
      if (dxgi === 70 || dxgi === 71 || dxgi === 72) format = 'BC1';
      else if (dxgi >= 73 && dxgi <= 75) format = 'BC2';
      else if (dxgi >= 76 && dxgi <= 78) format = 'BC3';
      else if (dxgi >= 97 && dxgi <= 99) format = 'BC7';
      else if (dxgi >= 27 && dxgi <= 32) {
        format = 'RGBA32';
        masks = [0xff, 0xff00, 0xff0000, 0xff000000];
      } else if (dxgi === 87 || dxgi === 88 || dxgi === 90 || dxgi === 91 || dxgi === 92 || dxgi === 93) {
        format = 'RGBA32';
        masks = [0xff0000, 0xff00, 0xff, dxgi === 88 || dxgi === 92 || dxgi === 93 ? 0 : 0xff000000];
      }
    }
  } else if ((pfFlags & 0x40) && bits === 32) {
    format = 'RGBA32';
    masks = [dv.getUint32(92, true), dv.getUint32(96, true), dv.getUint32(100, true), pfFlags & 0x1 ? dv.getUint32(104, true) : 0];
  }
  return { width, height, mipCount, format, dataOffset, masks };
}

function blockBytes(f: DdsFormat): number {
  return f === 'BC1' ? 8 : 16;
}

export function levelSize(f: DdsFormat, w: number, h: number): number {
  if (f === 'RGBA32') return w * h * 4;
  return Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * blockBytes(f);
}

// ---------------------------------------------------------------- block decoding

function expand565(c: number, out: Uint8Array, o: number): void {
  const r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
  out[o] = (r << 3) | (r >> 2);
  out[o + 1] = (g << 2) | (g >> 4);
  out[o + 2] = (b << 3) | (b >> 2);
  out[o + 3] = 255;
}

/** Decode a BC1 colour block into 16 RGBA pixels (row-major 4x4). */
export function decodeBC1Block(src: Uint8Array, o: number, out: Uint8Array, forceFour = false): void {
  const c0 = src[o] | (src[o + 1] << 8);
  const c1 = src[o + 2] | (src[o + 3] << 8);
  const pal = new Uint8Array(16);
  expand565(c0, pal, 0);
  expand565(c1, pal, 4);
  if (c0 > c1 || forceFour) {
    for (let k = 0; k < 3; k++) {
      pal[8 + k] = (2 * pal[k] + pal[4 + k] + 1) / 3;
      pal[12 + k] = (pal[k] + 2 * pal[4 + k] + 1) / 3;
    }
    pal[11] = 255;
    pal[15] = 255;
  } else {
    for (let k = 0; k < 3; k++) pal[8 + k] = (pal[k] + pal[4 + k]) >> 1;
    pal[11] = 255;
    pal[12] = pal[13] = pal[14] = pal[15] = 0;
  }
  const bits = (src[o + 4] | (src[o + 5] << 8) | (src[o + 6] << 16) | (src[o + 7] << 24)) >>> 0;
  for (let i = 0; i < 16; i++) {
    const idx = (bits >>> (2 * i)) & 3;
    out[i * 4] = pal[idx * 4];
    out[i * 4 + 1] = pal[idx * 4 + 1];
    out[i * 4 + 2] = pal[idx * 4 + 2];
    out[i * 4 + 3] = pal[idx * 4 + 3];
  }
}

function decodeBC3Alpha(src: Uint8Array, o: number, out: Uint8Array): void {
  const a0 = src[o], a1 = src[o + 1];
  const pal = [a0, a1];
  if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1 + 3) / 7 | 0);
  else {
    for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1 + 2) / 5 | 0);
    pal.push(0, 255);
  }
  let bits = 0n;
  for (let i = 0; i < 6; i++) bits |= BigInt(src[o + 2 + i]) << BigInt(8 * i);
  for (let i = 0; i < 16; i++) out[i * 4 + 3] = pal[Number((bits >> BigInt(3 * i)) & 7n)];
}

function decodeBlock(f: DdsFormat, src: Uint8Array, o: number, out: Uint8Array): void {
  if (f === 'BC1') decodeBC1Block(src, o, out);
  else if (f === 'BC2') {
    decodeBC1Block(src, o + 8, out, true);
    for (let i = 0; i < 16; i++) {
      const nib = (src[o + (i >> 1)] >> ((i & 1) * 4)) & 15;
      out[i * 4 + 3] = nib * 17;
    }
  } else if (f === 'BC3') {
    decodeBC1Block(src, o + 8, out, true);
    decodeBC3Alpha(src, o, out);
  } else out.fill(128);
}

// ---------------------------------------------------------------- image decoding

export interface DecodedImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  format: DdsFormat;
  sourceWidth: number;
  sourceHeight: number;
}

/**
 * Decode the top mip (or the largest mip within `maxDim`) to RGBA. If no
 * suitable mip exists, the image is box-downsampled by a power of two while
 * decoding, so an 8K sheet never needs 256 MB of RGBA in memory.
 */
export function decodeDds(buf: Uint8Array, maxDim = Infinity): DecodedImage {
  const info = readDdsInfo(buf);
  let { width: w, height: h } = info;
  let off = info.dataOffset;
  let level = 0;
  while (level + 1 < info.mipCount && Math.max(w, h) > maxDim) {
    off += levelSize(info.format, w, h);
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
    level++;
  }
  let f = 1;
  while (Math.max(w, h) / f > maxDim && f < 64) f *= 2;
  const ow = Math.max(1, Math.floor(w / f)), oh = Math.max(1, Math.floor(h / f));
  const out = new Uint8ClampedArray(ow * oh * 4);

  if (info.format === 'BC7' || info.format === 'UNKNOWN') {
    for (let i = 0; i < out.length; i += 4) {
      out[i] = out[i + 1] = out[i + 2] = 128;
      out[i + 3] = 255;
    }
    return { width: ow, height: oh, data: out, format: info.format, sourceWidth: info.width, sourceHeight: info.height };
  }

  // Decode in bands of `band` source rows, then box-average into output rows.
  const band = Math.max(4, f);
  const strip = new Uint8Array(w * band * 4);
  const blk = new Uint8Array(64);
  const bw = Math.max(1, Math.ceil(w / 4));
  const bb = blockBytes(info.format);
  const masks = info.masks ?? [0xff, 0xff00, 0xff0000, 0xff000000];
  const shifts = masks.map((m) => (m ? 31 - Math.clz32(m & -m) : 0));
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const acc = new Float64Array(ow * 4);
  for (let y0 = 0; y0 < h; y0 += band) {
    const rows = Math.min(band, h - y0);
    if (info.format === 'RGBA32') {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < w; x++) {
          const p = off + ((y0 + y) * w + x) * 4;
          if (p + 4 > buf.length) continue;
          const v = dv.getUint32(p, true);
          const o = (y * w + x) * 4;
          for (let c = 0; c < 4; c++) strip[o + c] = masks[c] ? ((v & masks[c]) >>> shifts[c]) & 255 : 255;
        }
      }
    } else {
      for (let by = y0 >> 2; by < (y0 + rows + 3) >> 2; by++) {
        for (let bx = 0; bx < bw; bx++) {
          const p = off + (by * bw + bx) * bb;
          if (p + bb > buf.length) blk.fill(128);
          else decodeBlock(info.format, buf, p, blk);
          for (let py = 0; py < 4; py++) {
            const sy = by * 4 + py - y0;
            if (sy < 0 || sy >= rows) continue;
            for (let px = 0; px < 4; px++) {
              const sx = bx * 4 + px;
              if (sx >= w) continue;
              const o = (sy * w + sx) * 4, q = (py * 4 + px) * 4;
              strip[o] = blk[q];
              strip[o + 1] = blk[q + 1];
              strip[o + 2] = blk[q + 2];
              strip[o + 3] = blk[q + 3];
            }
          }
        }
      }
    }
    for (let r = 0; r < rows; r += f) {
      const oy = (y0 + r) / f;
      if (oy >= oh) break;
      acc.fill(0);
      for (let dy = 0; dy < f && r + dy < rows; dy++) {
        const rowOff = (r + dy) * w * 4;
        for (let x = 0; x < ow * f; x++) {
          const s = rowOff + x * 4, d = (x / f | 0) * 4;
          acc[d] += strip[s];
          acc[d + 1] += strip[s + 1];
          acc[d + 2] += strip[s + 2];
          acc[d + 3] += strip[s + 3];
        }
      }
      const inv = 1 / (f * f);
      const base = oy * ow * 4;
      for (let i = 0; i < ow * 4; i++) out[base + i] = acc[i] * inv; // Uint8ClampedArray rounds
    }
  }
  return { width: ow, height: oh, data: out, format: info.format, sourceWidth: info.width, sourceHeight: info.height };
}

// ---------------------------------------------------------------- BC1 encoding

function to565(r: number, g: number, b: number): number {
  const q = (v: number, bits: number) => Math.max(0, Math.min((1 << bits) - 1, Math.round((v / 255) * ((1 << bits) - 1))));
  return (q(r, 5) << 11) | (q(g, 6) << 5) | q(b, 5);
}

/** Encode one 4x4 RGB block (16 RGBA pixels) to 8 bytes of BC1 (opaque 4-colour mode). */
export function encodeBC1Block(px: Uint8Array | Uint8ClampedArray, out: Uint8Array, o: number): void {
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < 16; i++) {
    mr += px[i * 4];
    mg += px[i * 4 + 1];
    mb += px[i * 4 + 2];
  }
  mr /= 16;
  mg /= 16;
  mb /= 16;
  let crr = 0, crg = 0, crb = 0, cgg = 0, cgb = 0, cbb = 0;
  for (let i = 0; i < 16; i++) {
    const r = px[i * 4] - mr, g = px[i * 4 + 1] - mg, b = px[i * 4 + 2] - mb;
    crr += r * r;
    crg += r * g;
    crb += r * b;
    cgg += g * g;
    cgb += g * b;
    cbb += b * b;
  }
  // Principal axis by power iteration.
  let ax = 0.577, ay = 0.577, az = 0.577;
  for (let it = 0; it < 6; it++) {
    const nx = crr * ax + crg * ay + crb * az;
    const ny = crg * ax + cgg * ay + cgb * az;
    const nz = crb * ax + cgb * ay + cbb * az;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) break;
    ax = nx / l;
    ay = ny / l;
    az = nz / l;
  }
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 16; i++) {
    const t = (px[i * 4] - mr) * ax + (px[i * 4 + 1] - mg) * ay + (px[i * 4 + 2] - mb) * az;
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  }
  const inset = (hi - lo) / 32;
  lo += inset;
  hi -= inset;
  let c0 = to565(mr + ax * hi, mg + ay * hi, mb + az * hi);
  let c1 = to565(mr + ax * lo, mg + ay * lo, mb + az * lo);
  if (c0 < c1) [c0, c1] = [c1, c0];
  let bits = 0;
  if (c0 !== c1) {
    const pal = new Uint8Array(16);
    expand565(c0, pal, 0);
    expand565(c1, pal, 4);
    for (let k = 0; k < 3; k++) {
      pal[8 + k] = (2 * pal[k] + pal[4 + k] + 1) / 3;
      pal[12 + k] = (pal[k] + 2 * pal[4 + k] + 1) / 3;
    }
    for (let i = 15; i >= 0; i--) {
      let best = 0, bestD = Infinity;
      for (let k = 0; k < 4; k++) {
        const dr = px[i * 4] - pal[k * 4], dg = px[i * 4 + 1] - pal[k * 4 + 1], db = px[i * 4 + 2] - pal[k * 4 + 2];
        const d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
      bits = (bits << 2) | best;
    }
  }
  out[o] = c0 & 255;
  out[o + 1] = c0 >> 8;
  out[o + 2] = c1 & 255;
  out[o + 3] = c1 >> 8;
  out[o + 4] = bits & 255;
  out[o + 5] = (bits >>> 8) & 255;
  out[o + 6] = (bits >>> 16) & 255;
  out[o + 7] = (bits >>> 24) & 255;
}

/** Legacy DDS header for a single-level DXT1 surface (matches texconv `-m 1`). */
export function bc1Header(width: number, height: number): Uint8Array {
  const h = new Uint8Array(128);
  const dv = new DataView(h.buffer);
  dv.setUint32(0, fourCC('DDS '), true);
  dv.setUint32(4, 124, true);
  // CAPS | HEIGHT | WIDTH | PIXELFORMAT | MIPMAPCOUNT | LINEARSIZE
  dv.setUint32(8, 0x1 | 0x2 | 0x4 | 0x1000 | 0x20000 | 0x80000, true);
  dv.setUint32(12, height, true);
  dv.setUint32(16, width, true);
  dv.setUint32(20, levelSize('BC1', width, height), true);
  dv.setUint32(24, 0, true);
  dv.setUint32(28, 1, true);
  dv.setUint32(76, 32, true);
  dv.setUint32(80, 0x4, true);
  dv.setUint32(84, fourCC('DXT1'), true);
  dv.setUint32(108, 0x1000, true); // DDSCAPS_TEXTURE
  return h;
}

/**
 * Encode RGBA pixels as a single-level BC1 DDS. `onProgress` is awaited every
 * few block rows so the UI stays responsive on 4K sheets.
 */
export async function encodeBC1Dds(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  onProgress?: (fraction: number) => Promise<void> | void,
): Promise<Uint8Array> {
  const bw = Math.ceil(width / 4), bh = Math.ceil(height / 4);
  const out = new Uint8Array(128 + bw * bh * 8);
  out.set(bc1Header(width, height), 0);
  const blk = new Uint8Array(64);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      for (let py = 0; py < 4; py++) {
        const y = Math.min(height - 1, by * 4 + py);
        for (let px = 0; px < 4; px++) {
          const x = Math.min(width - 1, bx * 4 + px);
          const s = (y * width + x) * 4, d = (py * 4 + px) * 4;
          blk[d] = rgba[s];
          blk[d + 1] = rgba[s + 1];
          blk[d + 2] = rgba[s + 2];
          blk[d + 3] = 255;
        }
      }
      encodeBC1Block(blk, out, 128 + (by * bw + bx) * 8);
    }
    if (onProgress && (by & 31) === 31) await onProgress(by / bh);
  }
  return out;
}
