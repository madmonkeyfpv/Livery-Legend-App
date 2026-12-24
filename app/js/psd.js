// Photoshop PSD / PSB reader that flattens the layers itself, so the paint kit's
// "GUIDES (hide before you export)" group can be left out even if it was visible when saved.
// Supports RGB and greyscale, 8 and 16 bit, raw / RLE / ZIP channels, groups, opacity,
// fill opacity, clipping masks, layer masks and the common blend modes.
// Anything it cannot reproduce (layer effects, adjustment and fill layers) is reported, and the
// caller can use the merged image that Photoshop stored instead.

import { inflate } from './png.js';

const UNSUPPORTED_KEYS = {
  lfx2: 'layer effects', lrFX: 'layer effects', levl: 'levels adjustment', curv: 'curves adjustment',
  hue2: 'hue/saturation adjustment', brit: 'brightness adjustment', blnc: 'colour balance adjustment',
  phfl: 'photo filter', mixr: 'channel mixer', selc: 'selective colour', vibA: 'vibrance adjustment',
  expA: 'exposure adjustment', grdm: 'gradient map', post: 'posterize', thrs: 'threshold', nvrt: 'invert',
  SoCo: 'solid colour fill layer', GdFl: 'gradient fill layer', PtFl: 'pattern fill layer', blwh: 'black & white adjustment',
  vmsk: 'vector mask', vsms: 'vector mask', SoLd: 'smart object', PlLd: 'smart object', SoLE: 'smart object',
};

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.p = 0;
  }
  u8() { return this.b[this.p++]; }
  u16() { const v = this.dv.getUint16(this.p); this.p += 2; return v; }
  i16() { const v = this.dv.getInt16(this.p); this.p += 2; return v; }
  u32() { const v = this.dv.getUint32(this.p); this.p += 4; return v; }
  i32() { const v = this.dv.getInt32(this.p); this.p += 4; return v; }
  u64() { const hi = this.u32(), lo = this.u32(); return hi * 4294967296 + lo; }
  str(n) { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(this.b[this.p++]); return s; }
  bytes(n) { const v = this.b.subarray(this.p, this.p + n); this.p += n; return v; }
}

export function isPSD(b) {
  return b.length > 26 && b[0] === 0x38 && b[1] === 0x42 && b[2] === 0x50 && b[3] === 0x53;
}

/** Parses the document. Returns { width, height, depth, mode, layers (flat, bottom first), tree, merged() }. */
export async function readPSD(bytes) {
  const r = new Reader(bytes);
  if (r.str(4) !== '8BPS') throw new Error('Not a Photoshop file');
  const version = r.u16();
  if (version !== 1 && version !== 2) throw new Error('Unknown PSD version');
  const big = version === 2;
  r.p += 6;
  const channels = r.u16(), height = r.u32(), width = r.u32(), depth = r.u16(), mode = r.u16();
  if (mode !== 3 && mode !== 1) throw new Error(`Colour mode ${({ 4: 'CMYK', 2: 'indexed', 9: 'Lab', 7: 'multichannel' })[mode] || mode} is not supported: save the file as RGB`);
  if (depth !== 8 && depth !== 16) throw new Error(`${depth}-bit PSD files are not supported: save as 8 or 16 bit`);
  const cmLen = r.u32();
  r.p += cmLen; // colour mode data
  const resLen = r.u32();
  r.p += resLen;
  const lmLen = big ? r.u64() : r.u32();
  const lmEnd = r.p + lmLen;
  let layers = [];
  if (lmLen > 0) {
    const liLen = big ? r.u64() : r.u32();
    const liEnd = r.p + liLen;
    if (liLen > 0) layers = await readLayerInfo(r, big, depth);
    r.p = liEnd;
    // global layer mask info
    if (r.p + 4 <= lmEnd) { const gl = r.u32(); r.p += gl; }
    // additional info at document level: 16/32-bit files keep their layers in Lr16 / Lr32
    while (r.p + 12 <= lmEnd) {
      const sig = r.str(4);
      if (sig !== '8BIM' && sig !== '8B64') break;
      const key = r.str(4);
      const len = big && ['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD'].includes(key) ? r.u64() : r.u32();
      const end = r.p + len;
      if ((key === 'Lr16' || key === 'Layr') && !layers.length) layers = await readLayerInfo(r, big, depth);
      r.p = end;
    }
  }
  r.p = lmEnd;
  const mergedAt = r.p;
  return {
    width, height, depth, mode, channels, layers,
    tree: buildTree(layers),
    async merged() { return readMerged(new Reader(bytes), mergedAt, width, height, channels, depth, mode, big); },
  };
}

async function readLayerInfo(r, big, depth) {
  let count = r.i16();
  count = Math.abs(count);
  const layers = [];
  for (let i = 0; i < count; i++) {
    const top = r.i32(), left = r.i32(), bottom = r.i32(), right = r.i32();
    const nch = r.u16();
    const chans = [];
    for (let c = 0; c < nch; c++) chans.push({ id: r.i16(), len: big ? r.u64() : r.u32() });
    const sig = r.str(4);
    if (sig !== '8BIM') throw new Error('Damaged PSD layer record');
    const blend = r.str(4);
    const opacity = r.u8(), clipping = r.u8(), flags = r.u8();
    r.p += 1;
    const extraLen = r.u32();
    const extraEnd = r.p + extraLen;
    // layer mask
    const mLen = r.u32();
    let mask = null;
    if (mLen >= 20) {
      const mEnd = r.p + mLen;
      const mt = r.i32(), ml = r.i32(), mb = r.i32(), mr = r.i32();
      const defaultColor = r.u8(), mflags = r.u8();
      mask = { top: mt, left: ml, bottom: mb, right: mr, defaultColor, disabled: !!(mflags & 2), relative: !!(mflags & 1) };
      if (mLen >= 36 && (mflags & 16) === 0) {
        // real user mask follows when there are two masks; keep the first (user) one
      }
      r.p = mEnd;
    } else r.p += mLen;
    const brLen = r.u32();
    r.p += brLen; // blending ranges
    const nameLen = r.u8();
    let name = r.str(nameLen);
    r.p += (4 - ((nameLen + 1) % 4)) % 4;
    let section = 0, sectionBlend = null, fillOpacity = 255;
    const unsupported = [];
    while (r.p + 12 <= extraEnd) {
      const s = r.str(4);
      if (s !== '8BIM' && s !== '8B64') break;
      const key = r.str(4);
      const len = big && ['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD'].includes(key) ? r.u64() : r.u32();
      const end = r.p + len;
      if (key === 'luni') {
        const n = r.u32();
        let u = '';
        for (let k = 0; k < n; k++) u += String.fromCharCode(r.u16());
        name = u.replace(/\0+$/, '');
      } else if (key === 'lsct' || key === 'lsdk') {
        section = r.u32();
        if (len >= 12) { r.p += 4; sectionBlend = r.str(4); }
      } else if (key === 'iOpa') {
        fillOpacity = r.u8();
      } else if (UNSUPPORTED_KEYS[key]) {
        if (key !== 'lfx2' && key !== 'lrFX' || effectsEnabled(r, end)) unsupported.push(UNSUPPORTED_KEYS[key]);
      }
      r.p = end;
    }
    r.p = extraEnd;
    layers.push({
      name, top, left, bottom, right, chans, blend, opacity, clipping, fillOpacity,
      hidden: !!(flags & 2), section, sectionBlend: sectionBlend || blend, mask, unsupported,
    });
  }
  // channel image data
  for (const L of layers) {
    const w = L.right - L.left, h = L.bottom - L.top;
    L.data = {};
    for (const ch of L.chans) {
      const start = r.p;
      let cw = w, chh = h;
      if (ch.id === -2 && L.mask) { cw = L.mask.right - L.mask.left; chh = L.mask.bottom - L.mask.top; }
      if (ch.len >= 2 && cw > 0 && chh > 0 && ch.id >= -2) {
        const comp = r.u16();
        L.data[ch.id] = await readChannel(r, comp, cw, chh, depth, big, start + ch.len);
      }
      r.p = start + ch.len;
    }
  }
  return layers;
}

function effectsEnabled(r, end) {
  // Cheap heuristic: an lfx2 descriptor with every effect switched off still contains 'enab' bool true
  // for the master switch. Look for 'masterFXSwitch' followed by a true bool.
  const s = r.b.subarray(r.p, end);
  const txt = String.fromCharCode.apply(null, s.subarray(0, Math.min(s.length, 4000)));
  const m = txt.indexOf('masterFXSwitch');
  if (m < 0) return true;
  const bool = txt.indexOf('bool', m);
  if (bool < 0) return true;
  if (s[bool + 4] === 0) return false;
  // master on: check that at least one effect is enabled
  let idx = 0, any = false;
  while ((idx = txt.indexOf('enab', idx + 1)) >= 0) {
    const b = txt.indexOf('bool', idx);
    if (b >= 0 && b - idx < 12 && s[b + 4] === 1) { any = true; break; }
  }
  return any;
}

async function readChannel(r, comp, w, h, depth, big, end) {
  const bps = depth / 8;
  const rowBytes = w * bps;
  let raw;
  if (comp === 0) {
    raw = r.bytes(rowBytes * h);
  } else if (comp === 1) {
    const counts = new Array(h);
    for (let y = 0; y < h; y++) counts[y] = big ? r.u32() : r.u16();
    raw = new Uint8Array(rowBytes * h);
    for (let y = 0; y < h; y++) {
      unpackBits(r.b, r.p, counts[y], raw, y * rowBytes, rowBytes);
      r.p += counts[y];
    }
  } else if (comp === 2 || comp === 3) {
    raw = await inflate(r.b.slice(r.p, end), 'deflate');
    if (comp === 3) unpredict(raw, w, h, bps);
  } else throw new Error('Unknown PSD compression ' + comp);
  if (bps === 1) return raw;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = raw[i * 2];
  return out;
}

function unpackBits(src, p, n, dst, o, len) {
  const end = p + n, dend = o + len;
  while (p < end && o < dend) {
    let c = src[p++];
    if (c > 127) c -= 256;
    if (c >= 0) { for (let i = 0; i <= c && o < dend; i++) dst[o++] = src[p++]; }
    else if (c !== -128) { const v = src[p++]; for (let i = 0; i < 1 - c && o < dend; i++) dst[o++] = v; }
  }
}

function unpredict(raw, w, h, bps) {
  if (bps === 1) {
    for (let y = 0; y < h; y++) for (let x = 1; x < w; x++) raw[y * w + x] = (raw[y * w + x] + raw[y * w + x - 1]) & 255;
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 1; x < w; x++) {
        const i = (y * w + x) * 2, j = i - 2;
        const v = (((raw[i] << 8) | raw[i + 1]) + ((raw[j] << 8) | raw[j + 1])) & 0xffff;
        raw[i] = v >> 8; raw[i + 1] = v & 255;
      }
    }
  }
}

async function readMerged(r, at, w, h, channels, depth, mode, big) {
  r.p = at;
  const comp = r.u16();
  const bps = depth / 8;
  const n = w * h;
  const nc = Math.min(channels, mode === 3 ? 4 : 2);
  const planes = [];
  if (comp === 1) {
    const counts = [];
    for (let i = 0; i < channels * h; i++) counts.push(big ? r.u32() : r.u16());
    for (let c = 0; c < nc; c++) {
      const raw = new Uint8Array(w * bps * h);
      for (let y = 0; y < h; y++) {
        const k = c * h + y;
        unpackBits(r.b, r.p, counts[k], raw, y * w * bps, w * bps);
        r.p += counts[k];
      }
      planes.push(raw);
    }
  } else if (comp === 0) {
    for (let c = 0; c < nc; c++) planes.push(r.bytes(n * bps));
  } else {
    const raw = await inflate(r.b.slice(r.p), 'deflate');
    if (comp === 3) unpredict(raw, w, h * channels, bps);
    for (let c = 0; c < nc; c++) planes.push(raw.subarray(c * n * bps, (c + 1) * n * bps));
  }
  const out = new Uint8Array(n * 4);
  const get = (pl, i) => (bps === 1 ? pl[i] : pl[i * 2]);
  for (let i = 0; i < n; i++) {
    if (mode === 3) {
      out[i * 4] = get(planes[0], i); out[i * 4 + 1] = get(planes[1], i); out[i * 4 + 2] = get(planes[2], i);
      out[i * 4 + 3] = 255;
    } else {
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = get(planes[0], i);
      out[i * 4 + 3] = 255;
    }
  }
  return { width: w, height: h, channels: 4, data: out };
}

/** Turns the flat bottom-first list into a tree of groups. */
function buildTree(layers) {
  const root = { name: '', children: [], group: true, hidden: false, opacity: 255, blend: 'pass' };
  const stack = [root];
  for (const L of layers) {
    if (L.section === 3) {
      // bounding divider: start of a group (its header comes later, above the children)
      const g = { name: '', children: [], group: true };
      stack[stack.length - 1].children.push(g);
      stack.push(g);
    } else if (L.section === 1 || L.section === 2) {
      const g = stack.length > 1 ? stack.pop() : { children: [] };
      Object.assign(g, { name: L.name, hidden: L.hidden, opacity: L.opacity, blend: L.sectionBlend, mask: L.mask, layer: L, group: true });
      if (stack.length === 0) stack.push(root);
    } else {
      stack[stack.length - 1].children.push({ ...L, group: false });
    }
  }
  return root;
}

export const isGuideName = (name) => /guide/i.test(name || '');

/**
 * Flattens the visible layers onto an RGBA image, in bands of rows to keep memory low.
 * options.hide(node) -> true to leave a layer or group out (default: guide groups).
 * Returns { image, hidden: [names], unsupported: [descriptions], layerCount }.
 */
export function flattenPSD(psd, options = {}) {
  const hide = options.hide || ((n) => isGuideName(n.name));
  const { width, height } = psd;
  const out = new Uint8Array(width * height * 4);
  const hiddenNames = new Set(), unsupported = new Set();
  let painted = 0;
  const BAND = 128;

  const drawGroup = (group, target, y0, y1) => {
    const kids = group.children;
    for (let i = 0; i < kids.length; i++) {
      const node = kids[i];
      if (node.hidden) continue;
      if (hide(node)) { hiddenNames.add(node.name); continue; }
      if (node.group) {
        const passThrough = node.blend === 'pass' && node.opacity === 255 && !(node.mask && !node.mask.disabled);
        if (passThrough) drawGroup(node, target, y0, y1);
        else {
          const buf = new Float32Array(width * (y1 - y0) * 4);
          drawGroup(node, buf, y0, y1);
          compositeBuffer(target, buf, node.opacity / 255, node.blend === 'pass' ? 'norm' : node.blend,
            node.mask && !node.mask.disabled ? node.mask : null, node.layer, width, y0, y1);
        }
        continue;
      }
      if (node.clipping) continue; // drawn with its base below
      for (const u of node.unsupported) unsupported.add(u);
      drawLayer(target, node, null, width, y0, y1);
      if (y0 === 0) painted++;
      for (let j = i + 1; j < kids.length && !kids[j].group && kids[j].clipping; j++) {
        const c = kids[j];
        if (c.hidden || hide(c)) continue;
        for (const u of c.unsupported) unsupported.add(u);
        drawLayer(target, c, node, width, y0, y1);
      }
    }
  };
  for (let y0 = 0; y0 < height; y0 += BAND) {
    const y1 = Math.min(height, y0 + BAND);
    const band = new Float32Array(width * (y1 - y0) * 4); // premultiplied, 0..1
    drawGroup(psd.tree, band, y0, y1);
    const base = y0 * width * 4;
    for (let i = 0, n = width * (y1 - y0); i < n; i++) {
      const a = band[i * 4 + 3];
      out[base + i * 4 + 3] = Math.round(a * 255);
      if (a > 0) for (let c = 0; c < 3; c++) out[base + i * 4 + c] = Math.round(Math.min(1, band[i * 4 + c] / a) * 255);
    }
  }
  return { image: { width, height, channels: 4, data: out }, hidden: [...hiddenNames], unsupported: [...unsupported], layerCount: painted };
}

function layerAlphaAt(L, x, y) {
  const w = L.right - L.left;
  if (x < L.left || x >= L.right || y < L.top || y >= L.bottom) return 0;
  const i = (y - L.top) * w + (x - L.left);
  let a = L.data[-1] ? L.data[-1][i] / 255 : 1;
  if (L.mask && !L.mask.disabled && L.data[-2]) a *= maskValue(L, L.mask, x, y);
  return a * (L.opacity / 255);
}

function maskValue(L, m, x, y) {
  if (x < m.left || x >= m.right || y < m.top || y >= m.bottom) return m.defaultColor / 255;
  const mw = m.right - m.left;
  return L.data[-2][(y - m.top) * mw + (x - m.left)] / 255;
}

function drawLayer(target, L, clipBase, width, by0, by1) {
  const w = L.right - L.left;
  if (w <= 0 || L.bottom - L.top <= 0) return;
  const R = L.data[0], G = L.data[1] || R, B = L.data[2] || R;
  if (!R) return;
  const op = (L.opacity / 255) * (L.fillOpacity / 255);
  const mode = L.blend;
  const A = L.data[-1];
  const useMask = L.mask && !L.mask.disabled && L.data[-2];
  const x0 = Math.max(0, L.left), x1 = Math.min(width, L.right), y0 = Math.max(by0, L.top), y1 = Math.min(by1, L.bottom);
  for (let y = y0; y < y1; y++) {
    const trow = (y - by0) * width;
    for (let x = x0; x < x1; x++) {
      const li = (y - L.top) * w + (x - L.left);
      let sa = (A ? A[li] / 255 : 1) * op;
      if (useMask) sa *= maskValue(L, L.mask, x, y);
      if (clipBase) sa *= layerAlphaAt(clipBase, x, y);
      if (sa <= 0) continue;
      blendPixel(target, (trow + x) * 4, R[li] / 255, G[li] / 255, B[li] / 255, sa, mode);
    }
  }
}

function compositeBuffer(target, buf, opacity, mode, mask, maskLayer, width, y0, y1) {
  const n = width * (y1 - y0);
  for (let i = 0; i < n; i++) {
    const sa = buf[i * 4 + 3];
    let a = sa * opacity;
    if (a <= 0) continue;
    if (mask && maskLayer && maskLayer.data[-2]) a *= maskValue(maskLayer, mask, i % width, y0 + ((i / width) | 0));
    blendPixel(target, i * 4, buf[i * 4] / sa, buf[i * 4 + 1] / sa, buf[i * 4 + 2] / sa, a, mode);
  }
}

// W3C compositing: co = cs*as*(1-ab) + cb*ab*(1-as) + as*ab*B(cb,cs); premultiplied target.
function blendPixel(t, o, sr, sg, sb, sa, mode) {
  const ab = t[o + 3];
  if (ab <= 0 || mode === 'norm' || mode === 'diss') {
    t[o] = sr * sa + t[o] * (1 - sa);
    t[o + 1] = sg * sa + t[o + 1] * (1 - sa);
    t[o + 2] = sb * sa + t[o + 2] * (1 - sa);
    t[o + 3] = sa + ab * (1 - sa);
    return;
  }
  const s = [sr, sg, sb];
  for (let c = 0; c < 3; c++) {
    const cb = t[o + c] / ab, cs = s[c];
    const B = blend(mode, cb, cs);
    t[o + c] = cs * sa * (1 - ab) + t[o + c] * (1 - sa) + sa * ab * B;
  }
  t[o + 3] = sa + ab * (1 - sa);
}

function blend(m, b, s) {
  switch (m) {
    case 'mul ': return b * s;
    case 'scrn': return b + s - b * s;
    case 'over': return b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
    case 'hLit': return s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
    case 'sLit': {
      if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return b + (2 * s - 1) * (d - b);
    }
    case 'dark': return Math.min(b, s);
    case 'lite': return Math.max(b, s);
    case 'diff': return Math.abs(b - s);
    case 'smud': return b + s - 2 * b * s;
    case 'div ': return s <= 0 ? 1 : Math.min(1, b / s);
    case 'idiv': return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    case 'fdiv': return s >= 1 ? 1 : Math.min(1, b / (1 - s));
    case 'lddg': return Math.min(1, b + s);
    case 'lbrn': return Math.max(0, b + s - 1);
    case 'fsub': return Math.max(0, b - s);
    case 'vLit': return s <= 0.5 ? (s <= 0 ? 0 : Math.max(0, 1 - (1 - b) / (2 * s))) : (s >= 1 ? 1 : Math.min(1, b / (2 * (1 - s))));
    case 'lLit': return Math.min(1, Math.max(0, b + 2 * s - 1));
    case 'pLit': return s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1);
    case 'hMix': return b + s >= 1 ? 1 : 0;
    default: return s;
  }
}

/** Names of layers and groups for display. */
export function describeTree(tree, depth = 0, out = []) {
  for (const n of tree.children.slice().reverse()) {
    out.push({ depth, name: n.name, group: n.group, hidden: !!n.hidden });
    if (n.group) describeTree(n, depth + 1, out);
  }
  return out;
}
