// DDS reader: BC1 (DXT1), BC2 (DXT3), BC3 (DXT5), BC7 and uncompressed 32/24-bit, top mip only.
// maxSize: block-compressed pictures larger than this are averaged down by 2 or 4 while decoding,
// so an 8192² texture never needs 256 MB at full size.
// BC7 tables are the standard ones from the D3D11 specification.

export function isDDS(b) {
  return b.length > 128 && b[0] === 0x44 && b[1] === 0x44 && b[2] === 0x53 && b[3] === 0x20;
}

export function decodeDDS(b, { maxSize = 0 } = {}) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const height = dv.getUint32(12, true), width = dv.getUint32(16, true);
  const pfFlags = dv.getUint32(80, true);
  const fourCC = String.fromCharCode(b[84], b[85], b[86], b[87]);
  let p = 128;
  let fmt;
  if (pfFlags & 4) {
    if (fourCC === 'DXT1') fmt = 'bc1';
    else if (fourCC === 'DXT2' || fourCC === 'DXT3') fmt = 'bc2';
    else if (fourCC === 'DXT4' || fourCC === 'DXT5') fmt = 'bc3';
    else if (fourCC === 'DX10') {
      const dxgi = dv.getUint32(128, true);
      p = 148;
      fmt = { 71: 'bc1', 72: 'bc1', 74: 'bc2', 75: 'bc2', 77: 'bc3', 78: 'bc3', 98: 'bc7', 99: 'bc7', 28: 'rgba', 29: 'rgba', 87: 'bgra', 91: 'bgra', 88: 'bgrx' }[dxgi];
      if (!fmt) throw new Error('DDS format ' + dxgi + ' is not supported; export the sheet as PNG');
    } else throw new Error('DDS compression ' + fourCC + ' is not supported; export the sheet as PNG');
  } else {
    const bits = dv.getUint32(88, true);
    const rm = dv.getUint32(92, true), gm = dv.getUint32(96, true), bm = dv.getUint32(100, true), am = (pfFlags & 1) ? dv.getUint32(104, true) : 0;
    return decodeMasked(b, p, width, height, bits, rm, gm, bm, am);
  }
  let f = 1;
  if (maxSize && fmt !== 'rgba' && fmt !== 'bgra' && fmt !== 'bgrx') while (f < 4 && width / f > maxSize && (width / f) % 2 === 0 && (height / f) % 2 === 0) f *= 2;
  if (f > 1) return decodeBlocksReduced(b, p, width, height, fmt, f);
  const out = new Uint8Array(width * height * 4);
  if (fmt === 'rgba' || fmt === 'bgra' || fmt === 'bgrx') {
    for (let i = 0; i < width * height; i++) {
      const s = p + i * 4, d = i * 4;
      if (fmt === 'rgba') { out[d] = b[s]; out[d + 1] = b[s + 1]; out[d + 2] = b[s + 2]; out[d + 3] = b[s + 3]; }
      else { out[d] = b[s + 2]; out[d + 1] = b[s + 1]; out[d + 2] = b[s]; out[d + 3] = fmt === 'bgrx' ? 255 : b[s + 3]; }
    }
    return { width, height, channels: 4, data: out };
  }
  const bw = Math.max(1, (width + 3) >> 2), bh = Math.max(1, (height + 3) >> 2);
  const blockSize = fmt === 'bc1' ? 8 : 16;
  const px = new Uint8Array(64);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const o = p + (by * bw + bx) * blockSize;
    if (fmt === 'bc1') bc1(b, o, px, true);
    else if (fmt === 'bc2') { bc1(b, o + 8, px, false); for (let i = 0; i < 16; i++) px[i * 4 + 3] = ((b[o + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17; }
    else if (fmt === 'bc3') { bc1(b, o + 8, px, false); bc3alpha(b, o, px); }
    else bc7(b, o, px);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const X = bx * 4 + x, Y = by * 4 + y;
      if (X >= width || Y >= height) continue;
      const d = (Y * width + X) * 4, s = (y * 4 + x) * 4;
      out[d] = px[s]; out[d + 1] = px[s + 1]; out[d + 2] = px[s + 2]; out[d + 3] = px[s + 3];
    }
  }
  return { width, height, channels: 4, data: out };
}

function decodeBlocksReduced(b, p, width, height, fmt, f) {
  const W = width / f, H = height / f, n = f * f;
  const out = new Uint8Array(W * H * 4);
  const bw = Math.max(1, (width + 3) >> 2), bh = Math.max(1, (height + 3) >> 2);
  const blockSize = fmt === 'bc1' ? 8 : 16;
  const px = new Uint8Array(64);
  const per = 4 / f; // output pixels per block side
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const o = p + (by * bw + bx) * blockSize;
    if (fmt === 'bc1') bc1(b, o, px, true);
    else if (fmt === 'bc2') { bc1(b, o + 8, px, false); for (let i = 0; i < 16; i++) px[i * 4 + 3] = ((b[o + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17; }
    else if (fmt === 'bc3') { bc1(b, o + 8, px, false); bc3alpha(b, o, px); }
    else bc7(b, o, px);
    for (let oy = 0; oy < per; oy++) for (let ox = 0; ox < per; ox++) {
      const X = bx * per + ox, Y = by * per + oy;
      if (X >= W || Y >= H) continue;
      let r = 0, g = 0, bl = 0, a = 0;
      for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
        const s = ((oy * f + j) * 4 + ox * f + i) * 4;
        r += px[s]; g += px[s + 1]; bl += px[s + 2]; a += px[s + 3];
      }
      const d = (Y * W + X) * 4;
      out[d] = (r + n / 2) / n; out[d + 1] = (g + n / 2) / n; out[d + 2] = (bl + n / 2) / n; out[d + 3] = (a + n / 2) / n;
    }
  }
  return { width: W, height: H, channels: 4, data: out };
}

function decodeMasked(b, p, w, h, bits, rm, gm, bm, am) {
  const bpp = bits >> 3;
  const out = new Uint8Array(w * h * 4);
  const ch = (v, m) => { if (!m) return 255; let s = 0; while (!((m >>> s) & 1)) s++; const max = m >>> s; return Math.round((((v & m) >>> s) * 255) / max); };
  for (let i = 0; i < w * h; i++) {
    let v = 0;
    for (let k = 0; k < bpp; k++) v |= b[p + i * bpp + k] << (8 * k);
    v >>>= 0;
    out[i * 4] = ch(v, rm); out[i * 4 + 1] = ch(v, gm); out[i * 4 + 2] = ch(v, bm); out[i * 4 + 3] = am ? ch(v, am) : 255;
  }
  return { width: w, height: h, channels: 4, data: out };
}

function rgb565(v) { return [((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31]; }

function bc1(b, o, px, allowAlpha) {
  const c0 = b[o] | (b[o + 1] << 8), c1 = b[o + 2] | (b[o + 3] << 8);
  const a = rgb565(c0), c = rgb565(c1);
  const pal = [[...a, 255], [...c, 255]];
  if (c0 > c1 || !allowAlpha) {
    pal.push([(2 * a[0] + c[0]) / 3, (2 * a[1] + c[1]) / 3, (2 * a[2] + c[2]) / 3, 255]);
    pal.push([(a[0] + 2 * c[0]) / 3, (a[1] + 2 * c[1]) / 3, (a[2] + 2 * c[2]) / 3, 255]);
  } else {
    pal.push([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2, 255]);
    pal.push([0, 0, 0, 0]);
  }
  const bits = (b[o + 4] | (b[o + 5] << 8) | (b[o + 6] << 16) | (b[o + 7] << 24)) >>> 0;
  for (let i = 0; i < 16; i++) {
    const q = pal[(bits >>> (2 * i)) & 3];
    px[i * 4] = Math.round(q[0]); px[i * 4 + 1] = Math.round(q[1]); px[i * 4 + 2] = Math.round(q[2]); px[i * 4 + 3] = q[3];
  }
}

function bc3alpha(b, o, px) {
  const a0 = b[o], a1 = b[o + 1];
  const pal = [a0, a1];
  if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7);
  else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5); pal.push(0, 255); }
  let lo = (b[o + 2] | (b[o + 3] << 8) | (b[o + 4] << 16)) >>> 0, hi = (b[o + 5] | (b[o + 6] << 8) | (b[o + 7] << 16)) >>> 0;
  for (let i = 0; i < 16; i++) {
    const idx = i < 8 ? (lo >>> (3 * i)) & 7 : (hi >>> (3 * (i - 8))) & 7;
    px[i * 4 + 3] = Math.round(pal[idx]);
  }
}

// ---- BC7
const MODES = [
  [3, 4, 0, 0, 4, 0, 1, 0, 3, 0], [2, 6, 0, 0, 6, 0, 0, 1, 3, 0], [3, 6, 0, 0, 5, 0, 0, 0, 2, 0], [2, 6, 0, 0, 7, 0, 1, 0, 2, 0],
  [1, 0, 2, 1, 5, 6, 0, 0, 2, 3], [1, 0, 2, 0, 7, 8, 0, 0, 2, 2], [1, 0, 0, 0, 7, 7, 1, 0, 4, 0], [2, 6, 0, 0, 5, 5, 1, 0, 2, 0],
]; // ns pb rb isb cb ab epb spb ib ib2
const SI2 = [0xcccc, 0x8888, 0xeeee, 0xecc8, 0xc880, 0xfeec, 0xfec8, 0xec80, 0xc800, 0xffec, 0xfe80, 0xe800, 0xffe8, 0xff00, 0xfff0, 0xf000, 0xf710, 0x008e, 0x7100, 0x08ce, 0x008c, 0x7310, 0x3100, 0x8cce, 0x088c, 0x3110, 0x6666, 0x366c, 0x17e8, 0x0ff0, 0x718e, 0x399c, 0xaaaa, 0xf0f0, 0x5a5a, 0x33cc, 0x3c3c, 0x55aa, 0x9696, 0xa55a, 0x73ce, 0x13c8, 0x324c, 0x3bdc, 0x6996, 0xc33c, 0x9966, 0x0660, 0x0272, 0x04e4, 0x4e40, 0x2720, 0xc936, 0x936c, 0x39c6, 0x639c, 0x9336, 0x9cc6, 0x817e, 0xe718, 0xccf0, 0x0fcc, 0x7744, 0xee22];
const SI3 = [0xaa685050, 0x6a5a5040, 0x5a5a4200, 0x5450a0a8, 0xa5a50000, 0xa0a05050, 0x5555a0a0, 0x5a5a5050, 0xaa550000, 0xaa555500, 0xaaaa5500, 0x90909090, 0x94949494, 0xa4a4a4a4, 0xa9a59450, 0x2a0a4250, 0xa5945040, 0x0a425054, 0xa5a5a500, 0x55a0a0a0, 0xa8a85454, 0x6a6a4040, 0xa4a45000, 0x1a1a0500, 0x0050a4a4, 0xaaa59090, 0x14696914, 0x69691400, 0xa08585a0, 0xaa821414, 0x50a4a450, 0x6a5a0200, 0xa9a58000, 0x5090a0a8, 0xa8a09050, 0x24242424, 0x00aa5500, 0x24924924, 0x24499224, 0x50a50a50, 0x500aa550, 0xaaaa4444, 0x66660000, 0xa5a0a5a0, 0x50a050a0, 0x69286928, 0x44aaaa44, 0x66666600, 0xaa444444, 0x54a854a8, 0x95809580, 0x96969600, 0xa85454a8, 0x80959580, 0xaa141414, 0x96960000, 0xaaaa1414, 0xa05050a0, 0xa0a5a5a0, 0x96000000, 0x40804080, 0xa9a8a9a8, 0xaaaaaa44, 0x2a4a5254];
const A2 = [15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2, 15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6, 6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15];
const A3a = [3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3, 3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15, 8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15, 3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3];
const A3b = [15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8, 15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8, 15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3, 6, 6, 8, 15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8];
const WEIGHTS = { 2: [0, 21, 43, 64], 3: [0, 9, 18, 27, 37, 46, 55, 64], 4: [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64] };

function bits(b, o, start, n) {
  let v = 0;
  for (let k = 0; k < n; k++) {
    const bit = start + k;
    v |= ((b[o + (bit >> 3)] >> (bit & 7)) & 1) << k;
  }
  return v;
}

function bc7(b, o, px) {
  const first = b[o];
  if (!first) { for (let i = 0; i < 16; i++) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 0; px[i * 4 + 3] = 255; } return; }
  let mode = 0;
  while (!(first & (1 << mode))) mode++;
  const [ns, pb, rb, isb, cb0, ab0, epb, spb, ib, ib2] = MODES[mode];
  let bit = mode + 1;
  const partition = bits(b, o, bit, pb); bit += pb;
  const rotation = bits(b, o, bit, rb); bit += rb;
  const indexSel = bits(b, o, bit, isb); bit += isb;
  const numep = ns * 2;
  const ep = [];
  for (let i = 0; i < numep; i++) ep.push([0, 0, 0, 255]);
  for (let c = 0; c < 3; c++) for (let i = 0; i < numep; i++) { ep[i][c] = bits(b, o, bit, cb0); bit += cb0; }
  if (ab0) for (let i = 0; i < numep; i++) { ep[i][3] = bits(b, o, bit, ab0); bit += ab0; }
  let cb = cb0, ab = ab0;
  if (epb) {
    cb++; if (ab) ab++;
    for (let i = 0; i < numep; i++) {
      const v = bits(b, o, bit, 1); bit++;
      for (let c = 0; c < (ab ? 4 : 3); c++) ep[i][c] = (ep[i][c] << 1) | v;
    }
  }
  if (spb) {
    cb++; if (ab) ab++;
    for (let i = 0; i < numep; i += 2) {
      const v = bits(b, o, bit, 1); bit++;
      for (let j = 0; j < 2; j++) for (let c = 0; c < (ab ? 4 : 3); c++) ep[i + j][c] = (ep[i + j][c] << 1) | v;
    }
  }
  const expand = (v, n) => { v = (v << (8 - n)) & 255; return v | (v >> n); };
  for (let i = 0; i < numep; i++) {
    for (let c = 0; c < 3; c++) ep[i][c] = expand(ep[i][c], cb);
    if (ab) ep[i][3] = expand(ep[i][3], ab);
  }
  const cw = WEIGHTS[ib], aw = WEIGHTS[ab && ib2 ? ib2 : ib];
  let cibit = bit;
  let aibit = cibit + 16 * ib - ns;
  for (let i = 0; i < 16; i++) {
    const s = (ns === 2 ? (SI2[partition] >> i) & 1 : ns === 3 ? (SI3[partition] >>> (2 * i)) & 3 : 0) * 2;
    let n = ib;
    if (i === 0) n--;
    else if (ns === 2 && i === A2[partition]) n--;
    else if (ns === 3 && (i === A3a[partition] || i === A3b[partition])) n--;
    const i0 = bits(b, o, cibit, n); cibit += n;
    let sc, sa;
    if (ab && ib2) {
      const n2 = i === 0 ? ib2 - 1 : ib2;
      const i1 = bits(b, o, aibit, n2); aibit += n2;
      if (indexSel) { sc = aw[i1]; sa = cw[i0]; } else { sc = cw[i0]; sa = aw[i1]; }
    } else { sc = sa = cw[i0]; }
    const e0 = ep[s], e1 = ep[s + 1];
    const col = [
      ((64 - sc) * e0[0] + sc * e1[0] + 32) >> 6,
      ((64 - sc) * e0[1] + sc * e1[1] + 32) >> 6,
      ((64 - sc) * e0[2] + sc * e1[2] + 32) >> 6,
      ((64 - sa) * e0[3] + sa * e1[3] + 32) >> 6,
    ];
    if (rotation) { const t = col[rotation - 1]; col[rotation - 1] = col[3]; col[3] = t; }
    px[i * 4] = col[0]; px[i * 4 + 1] = col[1]; px[i * 4 + 2] = col[2]; px[i * 4 + 3] = col[3];
  }
}
