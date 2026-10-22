import { describe, expect, it } from 'vitest';
import { bc1Header, decodeDds, encodeBC1Dds, encodeBC1Block, decodeBC1Block, readDdsInfo, levelSize } from '../src/dds/dds';

function gradient(w: number, h: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      px[i] = (x / (w - 1)) * 255;
      px[i + 1] = (y / (h - 1)) * 255;
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  return px;
}

function legacyHeader(w: number, h: number, mips: number, fourCC: string | null, masks?: number[]): Uint8Array {
  const hd = bc1Header(w, h);
  const dv = new DataView(hd.buffer);
  dv.setUint32(28, mips, true);
  if (fourCC) dv.setUint32(84, fourCC.charCodeAt(0) | (fourCC.charCodeAt(1) << 8) | (fourCC.charCodeAt(2) << 16) | (fourCC.charCodeAt(3) << 24), true);
  else {
    dv.setUint32(80, 0x41, true); // RGB | ALPHAPIXELS
    dv.setUint32(84, 0, true);
    dv.setUint32(88, 32, true);
    masks!.forEach((m, i) => dv.setUint32(92 + i * 4, m, true));
  }
  return hd;
}

describe('BC1', () => {
  it('encodes solid blocks exactly (within 565 quantisation)', () => {
    const px = new Uint8Array(64);
    for (let i = 0; i < 16; i++) px.set([200, 40, 90, 255], i * 4);
    const out = new Uint8Array(8);
    encodeBC1Block(px, out, 0);
    const dec = new Uint8Array(64);
    decodeBC1Block(out, 0, dec);
    for (let i = 0; i < 16; i++) {
      expect(Math.abs(dec[i * 4] - 200)).toBeLessThanOrEqual(4);
      expect(Math.abs(dec[i * 4 + 1] - 40)).toBeLessThanOrEqual(2);
      expect(Math.abs(dec[i * 4 + 2] - 90)).toBeLessThanOrEqual(4);
      expect(dec[i * 4 + 3]).toBe(255);
    }
  });

  it('round-trips a gradient image with low error', async () => {
    const w = 64, h = 32;
    const src = gradient(w, h);
    const dds = await encodeBC1Dds(src, w, h);
    const dec = decodeDds(dds);
    expect(dec.width).toBe(w);
    expect(dec.height).toBe(h);
    let err = 0;
    for (let i = 0; i < src.length; i += 4) for (let c = 0; c < 3; c++) err += Math.abs(src[i + c] - dec.data[i + c]);
    expect(err / (w * h * 3)).toBeLessThan(4);
  });

  it('writes a single-level DXT1 file with no mip chain', async () => {
    const dds = await encodeBC1Dds(gradient(32, 16), 32, 16);
    const info = readDdsInfo(dds);
    expect(info.format).toBe('BC1');
    expect(info.mipCount).toBe(1);
    expect(dds.length).toBe(128 + levelSize('BC1', 32, 16));
    expect(new TextDecoder().decode(dds.subarray(84, 88))).toBe('DXT1');
  });
});

describe('DDS decode', () => {
  it('decodes BC3 colour and alpha', () => {
    const hd = legacyHeader(4, 4, 1, 'DXT5');
    const block = new Uint8Array(16);
    block[0] = 255; // alpha0
    block[1] = 0; // alpha1, indices 0 -> all alpha 255
    // colour block: c0 = pure red 565 (0xF800), indices 0
    block[8] = 0x00;
    block[9] = 0xf8;
    const buf = new Uint8Array(128 + 16);
    buf.set(hd);
    buf.set(block, 128);
    const d = decodeDds(buf);
    expect(Array.from(d.data.subarray(0, 4))).toEqual([255, 0, 0, 255]);
  });

  it('decodes 32-bit BGRA with masks', () => {
    const hd = legacyHeader(2, 1, 1, null, [0xff0000, 0xff00, 0xff, 0xff000000]);
    const buf = new Uint8Array(128 + 8);
    buf.set(hd);
    buf.set([10, 20, 30, 255, 1, 2, 3, 4], 128); // B G R A
    const d = decodeDds(buf);
    expect(Array.from(d.data)).toEqual([30, 20, 10, 255, 3, 2, 1, 4]);
  });

  it('falls back to grey for BC7', () => {
    const hd = new Uint8Array(148);
    hd.set(bc1Header(8, 8));
    const dv = new DataView(hd.buffer);
    dv.setUint32(84, 0x30315844, true); // 'DX10'
    dv.setUint32(128, 98, true);
    const d = decodeDds(hd);
    expect(d.format).toBe('BC7');
    expect(d.data[0]).toBe(128);
  });

  it('uses an existing mip within maxDim, else downsamples while decoding', async () => {
    const big = await encodeBC1Dds(gradient(64, 64), 64, 64);
    const small = decodeDds(big, 16);
    expect([small.width, small.height]).toEqual([16, 16]);
    expect(small.sourceWidth).toBe(64);
    // Average of a horizontal gradient stays monotonic after downsampling.
    expect(small.data[0]).toBeLessThan(small.data[(16 - 1) * 4]);

    // With a mip chain, the 32x32 level is picked directly.
    const l0 = await encodeBC1Dds(gradient(64, 64), 64, 64);
    const l1 = await encodeBC1Dds(new Uint8ClampedArray(32 * 32 * 4).fill(255), 32, 32);
    const withMips = new Uint8Array(l0.length + l1.length - 128);
    withMips.set(l0);
    withMips.set(l1.subarray(128), l0.length);
    new DataView(withMips.buffer).setUint32(28, 2, true);
    const picked = decodeDds(withMips, 32);
    expect(picked.width).toBe(32);
    expect(picked.data[0]).toBeGreaterThan(250);
  });
});
