// Opens any picture a painter might drop: PNG, PSD/PSB, Krita (.kra), OpenRaster (.ora),
// TGA, DDS (BC1/BC2/BC3/BC7, uncompressed), and whatever the browser decodes (JPEG, WebP, BMP, GIF, AVIF).
// Always returns RGBA: { width, height, channels: 4, data }.
import { decodePNG, toRGBA, isPNG, Unsupported } from './png.js';
import { readPSD, flattenPSD, isPSD, describeTree, isGuideName } from './psd.js';
import { readZip } from './zip.js';
import { decodeDDS, isDDS } from './dds.js';

export const IMAGE_EXT = /\.(png|psd|psb|kra|ora|tga|dds|jpe?g|webp|bmp|gif|avif|tiff?)$/i;

export async function decodeAny(name, bytes, onNote = () => {}) {
  const lower = name.toLowerCase();
  if (isPNG(bytes)) {
    try { return toRGBA(await decodePNG(bytes)); }
    catch (e) { if (!(e instanceof Unsupported)) throw e; return browserDecode(bytes, 'image/png'); }
  }
  if (isPSD(bytes)) return decodePSD(bytes, onNote);
  if (isDDS(bytes)) return decodeDDS(bytes);
  if (lower.endsWith('.kra') || lower.endsWith('.ora')) return decodeLayeredZip(name, bytes, onNote);
  if (lower.endsWith('.tga')) return decodeTGA(bytes);
  const type = /\.jpe?g$/.test(lower) ? 'image/jpeg' : /\.webp$/.test(lower) ? 'image/webp' : /\.bmp$/.test(lower) ? 'image/bmp'
    : /\.gif$/.test(lower) ? 'image/gif' : /\.avif$/.test(lower) ? 'image/avif' : '';
  if (/\.tiff?$/.test(lower)) throw new Error('TIFF is not supported: export the sheet as PNG');
  return browserDecode(bytes, type);
}

async function browserDecode(bytes, type) {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new Error('This picture format needs a browser to open');
  const bmp = await createImageBitmap(new Blob([bytes], type ? { type } : {}), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return { width: d.width, height: d.height, channels: 4, data: new Uint8Array(d.data.buffer) };
}

async function decodePSD(bytes, onNote) {
  const psd = await readPSD(bytes);
  const tree = describeTree(psd.tree);
  if (!psd.layers.length) {
    onNote({ code: 'psd-merged', text: 'Photoshop file without layers: used its picture as saved' });
    return psd.merged();
  }
  const flat = flattenPSD(psd);
  if (flat.unsupported.length) {
    // Effects and adjustment layers only exist in Photoshop's own composite.
    const merged = await psd.merged();
    if (!isFlatColour(merged)) {
      onNote({ code: 'psd-merged', text: `Uses ${[...new Set(flat.unsupported)].join(', ')}: used the picture Photoshop saved with the file` + (tree.some((t) => isGuideName(t.name) && !t.hidden) ? ' (its visible guides are removed below)' : '') });
      return merged;
    }
    onNote({ code: 'psd-unsupported', text: `Could not reproduce ${[...new Set(flat.unsupported)].join(', ')}; the file has no saved composite to use instead. Rasterise those layers for an exact result` });
  }
  if (flat.hidden.length) onNote({ code: 'psd-guides', text: `Flattened ${flat.layerCount} layers, leaving out “${flat.hidden.join('”, “')}”` });
  else onNote({ code: 'psd-flat', text: `Flattened ${flat.layerCount} layers` });
  return flat.image;
}

function isFlatColour(img) {
  const d = img.data;
  for (let i = 4; i < d.length; i += 4 * 997) if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2]) return false;
  return true;
}

async function decodeLayeredZip(name, bytes, onNote) {
  const entries = await readZip(new Blob([bytes]));
  const byName = new Map(entries.map((e) => [e.name, e]));
  if (name.toLowerCase().endsWith('.ora') && byName.has('stack.xml')) {
    const xml = new TextDecoder().decode(await byName.get('stack.xml').read());
    const img = await flattenORA(xml, byName, onNote);
    if (img) return img;
  }
  const merged = byName.get('mergedimage.png');
  if (!merged) throw new Error('No merged picture in ' + name);
  onNote({ code: 'kra', text: 'Used the picture saved inside the file' });
  return toRGBA(await decodePNG(await merged.read()));
}

// OpenRaster: <stack> / <layer src x y opacity visibility composite-op>, first child on top.
async function flattenORA(xml, byName, onNote) {
  const tokens = [...xml.matchAll(/<(\/?)(stack|layer|image)\b([^>]*?)(\/?)>/g)];
  const attr = (s, k) => { const m = s.match(new RegExp(`\\b${k}="([^"]*)"`)); return m ? m[1] : null; };
  let W = 0, H = 0;
  const root = { children: [], hidden: false, name: '' };
  const stack = [root];
  for (const t of tokens) {
    const [, close, tag, attrs, selfClose] = t;
    if (tag === 'image' && !close) { W = +attr(attrs, 'w'); H = +attr(attrs, 'h'); continue; }
    if (tag === 'stack') {
      if (close) { stack.pop(); continue; }
      const g = { children: [], name: attr(attrs, 'name') || '', hidden: attr(attrs, 'visibility') === 'hidden', opacity: +(attr(attrs, 'opacity') ?? 1) };
      stack[stack.length - 1].children.push(g);
      if (!selfClose) stack.push(g);
      continue;
    }
    if (tag === 'layer' && !close) {
      stack[stack.length - 1].children.push({
        name: attr(attrs, 'name') || '', src: attr(attrs, 'src'), x: +(attr(attrs, 'x') || 0), y: +(attr(attrs, 'y') || 0),
        opacity: +(attr(attrs, 'opacity') ?? 1), hidden: attr(attrs, 'visibility') === 'hidden', op: attr(attrs, 'composite-op') || 'svg:src-over',
      });
    }
  }
  if (!W || !H) return null;
  const out = new Float32Array(W * H * 4);
  const left = [];
  let count = 0;
  const draw = async (node, opacity) => {
    for (const c of node.children.slice().reverse()) {
      if (c.hidden) continue;
      if (isGuideName(c.name)) { left.push(c.name); continue; }
      if (c.children) { await draw(c, opacity * c.opacity); continue; }
      const e = byName.get(c.src);
      if (!e) continue;
      if (c.op !== 'svg:src-over') onNote({ code: 'ora-blend', text: `Layer “${c.name}” uses ${c.op}; drawn as normal` });
      const img = toRGBA(await decodePNG(await e.read()));
      count++;
      const a0 = opacity * c.opacity;
      for (let y = 0; y < img.height; y++) {
        const ty = y + c.y;
        if (ty < 0 || ty >= H) continue;
        for (let x = 0; x < img.width; x++) {
          const tx = x + c.x;
          if (tx < 0 || tx >= W) continue;
          const s = (y * img.width + x) * 4, d = (ty * W + tx) * 4;
          const sa = (img.data[s + 3] / 255) * a0;
          if (!sa) continue;
          for (let k = 0; k < 3; k++) out[d + k] = (img.data[s + k] / 255) * sa + out[d + k] * (1 - sa);
          out[d + 3] = sa + out[d + 3] * (1 - sa);
        }
      }
    }
  };
  await draw(root, 1);
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const a = out[i * 4 + 3];
    data[i * 4 + 3] = Math.round(a * 255);
    if (a > 0) for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.round(Math.min(1, out[i * 4 + k] / a) * 255);
  }
  onNote({ code: 'ora', text: `Flattened ${count} layers` + (left.length ? `, leaving out “${left.join('”, “')}”` : '') });
  return { width: W, height: H, channels: 4, data };
}

export function decodeTGA(b) {
  const idLen = b[0], cmapType = b[1], type = b[2];
  const cmapStart = b[3] | (b[4] << 8), cmapLen = b[5] | (b[6] << 8), cmapBits = b[7];
  const w = b[12] | (b[13] << 8), h = b[14] | (b[15] << 8), bits = b[16], desc = b[17];
  if (![1, 2, 3, 9, 10, 11].includes(type)) throw new Error('Unsupported TGA type ' + type);
  let p = 18 + idLen;
  let cmap = null;
  if (cmapType === 1) {
    const cb = Math.ceil(cmapBits / 8);
    cmap = b.subarray(p, p + cmapLen * cb);
    p += cmapLen * cb;
  }
  const bpp = Math.ceil(bits / 8);
  const n = w * h;
  const raw = new Uint8Array(n * bpp);
  if (type >= 9) {
    let o = 0;
    while (o < raw.length) {
      const c = b[p++];
      const count = (c & 127) + 1;
      if (c & 128) { const px = b.subarray(p, p + bpp); p += bpp; for (let k = 0; k < count; k++) { raw.set(px, o); o += bpp; } }
      else { raw.set(b.subarray(p, p + count * bpp), o); p += count * bpp; o += count * bpp; }
    }
  } else raw.set(b.subarray(p, p + raw.length));
  const out = new Uint8Array(n * 4);
  const topDown = (desc & 0x20) !== 0, rightLeft = (desc & 0x10) !== 0;
  const alphaBits = desc & 15;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sy = topDown ? y : h - 1 - y, sx = rightLeft ? w - 1 - x : x;
    const s = (sy * w + sx) * bpp, d = (y * w + x) * 4;
    let r, g, bl, a = 255;
    if (type === 1 || type === 9) {
      const idx = (bpp === 2 ? raw[s] | (raw[s + 1] << 8) : raw[s]) - cmapStart;
      const cb = Math.ceil(cmapBits / 8);
      bl = cmap[idx * cb]; g = cmap[idx * cb + 1]; r = cmap[idx * cb + 2]; if (cb === 4) a = cmap[idx * cb + 3];
    } else if (type === 3 || type === 11) { r = g = bl = raw[s]; if (bpp === 2) a = raw[s + 1]; }
    else if (bpp === 2) {
      const v = raw[s] | (raw[s + 1] << 8);
      r = ((v >> 10) & 31) * 255 / 31; g = ((v >> 5) & 31) * 255 / 31; bl = (v & 31) * 255 / 31;
      if (alphaBits) a = v & 0x8000 ? 255 : 0;
    } else { bl = raw[s]; g = raw[s + 1]; r = raw[s + 2]; if (bpp === 4 && alphaBits) a = raw[s + 3]; }
    out[d] = r; out[d + 1] = g; out[d + 2] = bl; out[d + 3] = a;
  }
  return { width: w, height: h, channels: 4, data: out };
}
