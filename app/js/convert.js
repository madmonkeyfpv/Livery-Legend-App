// Turns any picture of a sheet into a file that meets the NVAN paint kit spec:
// 4096 x 4096, 8-bit RGB PNG, guides hidden, details on top, nothing transparent.
import { SIZE, SHEETS, sheetById, areaAt } from './kit.js';

export const DEFAULT_OPTIONS = {
  removeGuides: true,     // take baked-in guide layers back out
  restoreDetails: true,   // put the DETAILS layer back on top if it is missing
  stencils: 'auto',       // auto | original | light
};

const LUMA = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// ---------------------------------------------------------------- geometry

export const ORIENTATIONS = [
  { id: 'none', label: 'as is' },
  { id: 'flipY', label: 'flipped upside down' },
  { id: 'flipX', label: 'mirrored left to right' },
  { id: 'rot180', label: 'turned 180°' },
  { id: 'rot90', label: 'turned 90° clockwise' },
  { id: 'rot270', label: 'turned 90° anticlockwise' },
  { id: 'transpose', label: 'mirrored across the diagonal' },
  { id: 'transverse', label: 'mirrored across the other diagonal' },
];

/** Where template pixel (x, y) is in an input of the same size that was transformed by `o`. */
function srcCoord(o, x, y, w, h) {
  switch (o) {
    case 'flipY': return [x, h - 1 - y];
    case 'flipX': return [w - 1 - x, y];
    case 'rot180': return [w - 1 - x, h - 1 - y];
    case 'rot90': return [w - 1 - y, x];      // input = template turned clockwise
    case 'rot270': return [y, h - 1 - x];
    case 'transpose': return [y, x];
    case 'transverse': return [w - 1 - y, h - 1 - x];
    default: return [x, y];
  }
}

/** Undo an orientation: returns a new RGBA image in template orientation. */
export function reorient(img, o) {
  if (o === 'none') return img;
  const { width: w, height: h, data } = img;
  const out = new Uint8Array(w * h * 4);
  const u32in = new Uint32Array(data.buffer, data.byteOffset, w * h);
  const u32out = new Uint32Array(out.buffer);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [sx, sy] = srcCoord(o, x, y, w, h);
      u32out[y * w + x] = u32in[sy * w + sx];
    }
  }
  return { width: w, height: h, channels: 4, data: out };
}

// ---------------------------------------------------------------- identification

const NAME_HINTS = [
  // [sheet, whole words, word parts]
  ['a320_engines_cfm', ['cfm', 'cfm56'], ['cfm56', 'cfm_', 'cfm-']],
  ['a320_engines_iae', ['iae', 'v2500', 'v2527', 'v2533'], ['v2500', 'v2527', 'iae_', 'iae-']],
  ['a320_engines_leap', ['leap', 'leap1a', 'neo', '1a'], ['leap']],
  ['a320_fuselage', ['fus', 'fuse', 'body', 'hull', 'cabin'], ['fuselage', 'fuselag']],
  ['a320_tail', ['fin', 'vtp', 'htp', 'stab', 'rudder', 'elevator', 'empennage', 'tailplane'], ['tail', 'stabili', 'empennage']],
  ['a320_wings', ['wing', 'wings', 'flap', 'flaps', 'aileron', 'sharklet', 'winglet', 'wingtip'], ['wing', 'sharklet']],
];

export function guessFromName(fileName) {
  const original = fileName.split(/[\\/]/).pop().replace(/\.[A-Za-z0-9]+$/, '');
  const stem = original.toLowerCase();
  for (const s of SHEETS) if (stem === s.id) return { id: s.id, exact: true };
  const words = original.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (const [id, whole, parts] of NAME_HINTS) {
    if (words.some((w) => whole.includes(w)) || parts.some((p) => stem.includes(p))) return { id, exact: false };
  }
  if (words.some((w) => /^(eng|engine|engines|nacelle|nacelles|cowl|cowling|pylon)$/.test(w)) || stem.includes('engine')) return { id: null, engine: true, exact: false };
  return null;
}

/**
 * Scores the image (RGBA, 4096², template size) against every sheet and orientation
 * using the kit's detail samples (details stay visible in a correct export) and the
 * "not used" background samples. Returns sorted [{ id, orientation, details, unused, score }].
 */
export function scoreSheets(img, index, allowRotations = true) {
  const { width: w, height: h, data } = img;
  const unused = index.unused;
  const results = [];
  const orients = allowRotations && w === h ? ORIENTATIONS.map((o) => o.id) : ['none', 'flipY', 'flipX', 'rot180'];
  for (const s of SHEETS) {
    const info = index.sheets[s.id];
    for (const o of orients) {
      let dm = 0, dn = 0, um = 0, un = 0;
      const near = (i, r, g, b, t) => Math.abs(data[i] - r) <= t && Math.abs(data[i + 1] - g) <= t && Math.abs(data[i + 2] - b) <= t;
      for (const [x, y, r, g, b, gr, gg, gb] of info.detailSamples) {
        const [sx, sy] = srcCoord(o, Math.min(w - 1, Math.round((x * w) / SIZE)), Math.min(h - 1, Math.round((y * h) / SIZE)), w, h);
        const i = (sy * w + sx) * 4;
        if (data[i + 3] < 128) continue;
        dn++;
        if (near(i, r, g, b, 14) || near(i, gr, gg, gb, 14)) dm++;
      }
      for (const [x, y, gr, gg, gb] of info.unusedSamples) {
        const [sx, sy] = srcCoord(o, Math.min(w - 1, Math.round((x * w) / SIZE)), Math.min(h - 1, Math.round((y * h) / SIZE)), w, h);
        const i = (sy * w + sx) * 4;
        un++;
        if (data[i + 3] < 128 || near(i, unused[0], unused[1], unused[2], 8) || near(i, gr, gg, gb, 8)) um++;
      }
      const details = dn > 100 ? dm / dn : 0;
      const unusedScore = un ? um / un : 0;
      results.push({ id: s.id, orientation: o, details, unused: unusedScore, score: details * 0.8 + unusedScore * 0.2 });
    }
  }
  // symmetric sheets (the tail) score the same mirrored: prefer the picture as it is
  results.sort((a, b) => (Math.abs(b.score - a.score) < 0.02 ? (a.orientation === 'none' ? -1 : b.orientation === 'none' ? 1 : 0) : b.score - a.score));
  return results;
}

/**
 * Decides the sheet and orientation from the file name and the content.
 * Returns { id, orientation, confidence: 'high'|'medium'|'low', notes: [] } or { id: null }.
 */
export function identify(img, fileName, index) {
  const name = guessFromName(fileName);
  const scores = scoreSheets(img, index);
  const best = scores[0];
  const notes = [];
  const contentSure = best.details >= 0.55;
  const asIs = scores.find((s) => s.id === best.id && s.orientation === 'none');
  if (asIs && best.score - asIs.score < 0.03) Object.assign(best, asIs);
  const bestOther = scores.find((s) => s.id !== best.id);
  const margin = best.score - (bestOther ? bestOther.score : 0);
  if (contentSure && margin > 0.08) {
    if (name && name.id && name.id !== best.id) notes.push(`Named like ${sheetById(name.id).label} but the picture is the ${sheetById(best.id).label} sheet`);
    if (best.orientation !== 'none') notes.push(`Picture was ${ORIENTATIONS.find((o) => o.id === best.orientation).label}; turned back`);
    return { id: best.id, orientation: best.orientation, confidence: 'high', notes, scores };
  }
  if (name && name.id) {
    const mine = scores.find((s) => s.id === name.id && s.orientation === 'none');
    return { id: name.id, orientation: 'none', confidence: name.exact ? 'high' : 'medium', notes, scores, contentScore: mine };
  }
  if (name && name.engine) {
    const eng = scores.filter((s) => s.id.includes('engines') && s.orientation === 'none')[0];
    notes.push(`Engine type not in the name; looks most like ${sheetById(eng.id).label}`);
    return { id: eng.id, orientation: 'none', confidence: 'low', notes, scores };
  }
  if (best.score >= 0.5) {
    return { id: best.id, orientation: best.orientation, confidence: 'medium', notes, scores };
  }
  return { id: null, scores };
}

// ---------------------------------------------------------------- resampling

/** Box/bilinear resample RGBA to size x size (exact 2x/4x box when possible). */
export function resample(img, size = SIZE) {
  const { width: w, height: h, data } = img;
  if (w === size && h === size) return img;
  const out = new Uint8Array(size * size * 4);
  const fx = w / size, fy = h / size;
  if (fx >= 1 && fy >= 1 && Number.isInteger(fx) && Number.isInteger(fy)) {
    const n = fx * fy;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < fy; j++) for (let i = 0; i < fx; i++) {
        const s = ((y * fy + j) * w + x * fx + i) * 4;
        const al = data[s + 3];
        r += data[s] * al; g += data[s + 1] * al; b += data[s + 2] * al; a += al;
      }
      const d = (y * size + x) * 4;
      if (a) { out[d] = Math.round(r / a); out[d + 1] = Math.round(g / a); out[d + 2] = Math.round(b / a); }
      out[d + 3] = Math.round(a / n);
    }
    return { width: size, height: size, channels: 4, data: out };
  }
  // separable triangle filter scaled to the reduction factor (bilinear when enlarging)
  const tmp = new Float32Array(size * h * 4);
  resample1D(data, w, h, tmp, size, true);
  const out2 = new Float32Array(size * size * 4);
  resample1D(tmp, size, h, out2, size, false);
  for (let i = 0; i < size * size; i++) {
    const a = out2[i * 4 + 3];
    out[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(a)));
    for (let c = 0; c < 3; c++) out[i * 4 + c] = a > 0 ? Math.max(0, Math.min(255, Math.round(out2[i * 4 + c] / a))) : 0;
  }
  return { width: size, height: size, channels: 4, data: out };
}

// horizontal (true) or vertical pass; input premultiplied on first pass
function resample1D(src, w, h, dst, n, horizontal) {
  const len = horizontal ? w : h;
  const scale = len / n;
  const support = Math.max(1, scale);
  for (let o = 0; o < n; o++) {
    const center = (o + 0.5) * scale - 0.5;
    const lo = Math.max(0, Math.floor(center - support)), hi = Math.min(len - 1, Math.ceil(center + support));
    const taps = [];
    let sum = 0;
    for (let k = lo; k <= hi; k++) {
      const wgt = Math.max(0, 1 - Math.abs(k - center) / support);
      if (wgt > 0) { taps.push(k, wgt); sum += wgt; }
    }
    const lines = horizontal ? h : w;
    for (let l = 0; l < lines; l++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let t = 0; t < taps.length; t += 2) {
        const k = taps[t], wgt = taps[t + 1] / sum;
        const s = horizontal ? (l * w + k) * 4 : (k * w + l) * 4;
        if (horizontal) {
          const al = src[s + 3];
          r += src[s] * al * wgt; g += src[s + 1] * al * wgt; b += src[s + 2] * al * wgt; a += al * wgt;
        } else {
          r += src[s] * wgt; g += src[s + 1] * wgt; b += src[s + 2] * wgt; a += src[s + 3] * wgt;
        }
      }
      const d = horizontal ? (l * n + o) * 4 : (o * w + l) * 4;
      dst[d] = r; dst[d + 1] = g; dst[d + 2] = b; dst[d + 3] = a;
    }
  }
}

// ---------------------------------------------------------------- helpers

/** Mean colour of `rgb` (3 channels) over `mask` pixels, on a grid of cell x cell, with holes filled. */
function maskedGrid(rgb, mask, size, cell) {
  const g = size / cell;
  const sum = new Float32Array(g * g * 3), cnt = new Float32Array(g * g);
  for (let y = 0; y < size; y++) {
    const gy = (y / cell) | 0;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (!mask[i]) continue;
      const k = gy * g + ((x / cell) | 0);
      sum[k * 3] += rgb[i * 3]; sum[k * 3 + 1] += rgb[i * 3 + 1]; sum[k * 3 + 2] += rgb[i * 3 + 2];
      cnt[k]++;
    }
  }
  const col = new Float32Array(g * g * 3);
  for (let k = 0; k < g * g; k++) if (cnt[k]) for (let c = 0; c < 3; c++) col[k * 3 + c] = sum[k * 3 + c] / cnt[k];
  pushPull(col, cnt.map((c) => (c > 0 ? 1 : 0)), g, g);
  return { g, cell, col };
}

function sampleGrid(grid, x, y, out) {
  const { g, cell, col } = grid;
  const fx = Math.min(g - 1, Math.max(0, (x + 0.5) / cell - 0.5)), fy = Math.min(g - 1, Math.max(0, (y + 0.5) / cell - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(g - 1, x0 + 1), y1 = Math.min(g - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  for (let c = 0; c < 3; c++) {
    const a = col[(y0 * g + x0) * 3 + c] * (1 - tx) + col[(y0 * g + x1) * 3 + c] * tx;
    const b = col[(y1 * g + x0) * 3 + c] * (1 - tx) + col[(y1 * g + x1) * 3 + c] * tx;
    out[c] = a * (1 - ty) + b * ty;
  }
  return out;
}

/**
 * Fills pixels whose weight is 0 from their surroundings (pyramid push-pull).
 * col: Float32Array w*h*3 (values where weight > 0), weight: 0..1 per pixel.
 */
export function pushPull(col, weight, w, h) {
  if (w <= 1 && h <= 1) return;
  const W = Math.max(1, Math.ceil(w / 2)), H = Math.max(1, Math.ceil(h / 2));
  const c2 = new Float32Array(W * H * 3), w2 = new Float32Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, k = (y >> 1) * W + (x >> 1), wt = weight[i];
    if (!wt) continue;
    c2[k * 3] += col[i * 3] * wt; c2[k * 3 + 1] += col[i * 3 + 1] * wt; c2[k * 3 + 2] += col[i * 3 + 2] * wt;
    w2[k] += wt;
  }
  let any = false, all = true;
  for (let k = 0; k < W * H; k++) {
    if (w2[k] > 0) { c2[k * 3] /= w2[k]; c2[k * 3 + 1] /= w2[k]; c2[k * 3 + 2] /= w2[k]; any = true; w2[k] = Math.min(1, w2[k]); }
    else all = false;
  }
  if (!any) return;
  if (!all) pushPull(c2, w2, W, H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (weight[i] >= 1) continue;
    // bilinear from the coarser level
    const fx = Math.min(W - 1, Math.max(0, (x - 0.5) / 2)), fy = Math.min(H - 1, Math.max(0, (y - 0.5) / 2));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0, wt = weight[i];
    for (let c = 0; c < 3; c++) {
      const a = c2[(y0 * W + x0) * 3 + c] * (1 - tx) + c2[(y0 * W + x1) * 3 + c] * tx;
      const b = c2[(y1 * W + x0) * 3 + c] * (1 - tx) + c2[(y1 * W + x1) * 3 + c] * tx;
      col[i * 3 + c] = col[i * 3 + c] * wt + (a * (1 - ty) + b * ty) * (1 - wt);
    }
  }
}

/** Fills holes (mask) in an RGB image from pixels where known(i) is true, tile by tile. */
function inpaint(rgb, holes, known, size) {
  const T = 256, A = 96;
  for (let ty = 0; ty < size; ty += T) for (let tx = 0; tx < size; tx += T) {
    let has = false;
    for (let y = ty; y < ty + T && !has; y++) for (let x = tx; x < tx + T; x++) if (holes[y * size + x]) { has = true; break; }
    if (!has) continue;
    const x0 = Math.max(0, tx - A), y0 = Math.max(0, ty - A), x1 = Math.min(size, tx + T + A), y1 = Math.min(size, ty + T + A);
    const w = x1 - x0, h = y1 - y0;
    const col = new Float32Array(w * h * 3), wt = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y0 + y) * size + x0 + x, k = y * w + x;
      if (!holes[i] && known(i)) { wt[k] = 1; col[k * 3] = rgb[i * 3]; col[k * 3 + 1] = rgb[i * 3 + 1]; col[k * 3 + 2] = rgb[i * 3 + 2]; }
    }
    pushPull(col, wt, w, h);
    for (let y = ty; y < Math.min(size, ty + T); y++) for (let x = tx; x < Math.min(size, tx + T); x++) {
      const i = y * size + x;
      if (!holes[i]) continue;
      const k = (y - y0) * w + (x - x0);
      rgb[i * 3] = Math.round(col[k * 3]); rgb[i * 3 + 1] = Math.round(col[k * 3 + 1]); rgb[i * 3 + 2] = Math.round(col[k * 3 + 2]);
    }
  }
}

export function connectedComponents(mask, size) {
  // mask: Uint8Array; returns [{ pixels: Int32Array, x0, y0, x1, y1 }], 8-connected
  const seen = new Uint8Array(mask.length);
  const comps = [];
  const stack = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    const px = [];
    let x0 = size, y0 = size, x1 = 0, y1 = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const p = stack.pop();
      px.push(p);
      const x = p % size, y = (p / size) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const q = ny * size + nx;
        if (mask[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    comps.push({ pixels: Int32Array.from(px), x0, y0, x1, y1 });
  }
  return comps;
}

/**
 * The DETAILS pixels that belong to large filled shapes (not outlines, lines or small markings): surfaces
 * NVAN paints the same on every livery. Cached per sheet on the kit.
 */
function solidDetails(kit, sheetId, D) {
  if (!kit.solidDetails) kit.solidDetails = new Map();
  let list = kit.solidDetails.get(sheetId);
  if (!list) {
    const m = new Uint8Array(SIZE * SIZE);
    for (let i = 0; i < m.length; i++) m[i] = D[i * 4 + 3] > 0 ? 1 : 0;
    const keep = [];
    for (const c of connectedComponents(m, SIZE)) {
      const box = (c.x1 - c.x0 + 1) * (c.y1 - c.y0 + 1);
      if (c.pixels.length >= 20000 && c.pixels.length >= 0.5 * box) keep.push(c.pixels);
    }
    list = new Int32Array(keep.reduce((a, p) => a + p.length, 0));
    let k = 0;
    for (const p of keep) { list.set(p, k); k += p.length; }
    kit.solidDetails.set(sheetId, list);
  }
  const out = new Uint8Array(SIZE * SIZE);
  for (const p of list) out[p] = 1;
  return out;
}

// ---------------------------------------------------------------- the conversion

/**
 * img: RGBA at 4096², already in template orientation.
 * Returns { rgb: Uint8Array (4096² x 3), report: { fixes: [], warnings: [], info: [], stats } }.
 */
export async function processSheet(img, sheetId, kit, options = {}, progress = () => {}) {
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const index = await kit.index();
  const sheet = sheetById(sheetId);
  const n = SIZE * SIZE;
  const fixes = [], warnings = [], info = [];
  const stats = {};
  const src = img.data;

  progress('Reading template layers');
  const white = await kit.layer(sheetId, 'white');
  const details = await kit.layer(sheetId, 'details');
  const zones = await kit.layer(sheetId, 'zones');
  const D = details.data, Z = zones.data, W = white.data;

  // 1. Transparency: what is see-through shows the white aircraft beneath.
  const rgb = new Uint8Array(n * 3);
  let transparent = 0;
  for (let i = 0; i < n; i++) {
    const a = src[i * 4 + 3];
    if (a === 255) { rgb[i * 3] = src[i * 4]; rgb[i * 3 + 1] = src[i * 4 + 1]; rgb[i * 3 + 2] = src[i * 4 + 2]; continue; }
    transparent++;
    const t = a / 255;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(src[i * 4 + c] * t + W[i * 3 + c] * (1 - t));
  }
  stats.transparentPixels = transparent;
  if (transparent > n * 0.001) fixes.push({ code: 'transparent', text: `${pct(transparent / n)} of the picture was see-through: filled with the template's white aircraft` });

  // 2. Guides left visible: detect each guide layer and take it back out.
  const holes = new Uint8Array(n);
  if (opt.removeGuides) {
    progress('Looking for guide layers');
    // estimate of the paint under each pixel from nearby pixels that no guide or detail covers
    const [gn, go, gk, gs] = [await kit.layer(sheetId, 'g-names'), await kit.layer(sheetId, 'g-outlines'), await kit.layer(sheetId, 'g-keep'), await kit.layer(sheetId, 'g-shading')];
    const keepRed = index.keepRed, keepGrey = index.keepGrey;
    const layers = [
      { name: 'Names', label: 'labels', test: 'exact', get: (i, o) => { o[0] = gn.data[i * 4]; o[1] = gn.data[i * 4 + 1]; o[2] = gn.data[i * 4 + 2]; return gn.data[i * 4 + 3] / 255; } },
      { name: 'Outlines', label: 'outlines', test: 'exact', get: (i, o) => { o[0] = go.data[i * 4]; o[1] = go.data[i * 4 + 1]; o[2] = go.data[i * 4 + 2]; return go.data[i * 4 + 3] / 255; } },
      { name: 'Keep clear', label: 'keep-clear tint', test: 'edge', get: (i, o) => { const k = gk.data[i]; if (!k) return 0; const c = k === 1 ? keepRed : keepGrey; o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; return c[3] / 255; } },
      { name: 'Shading', label: 'shading', test: 'edge', get: (i, o) => { o[0] = o[1] = o[2] = 0; return gs.data[i] / 255; } },
    ];
    // a pixel is "clean" for comparisons when no guide layer above the tested one and no detail covers it
    const cover = (i) => holes[i] === 1;
    const G = [0, 0, 0], Gj = [0, 0, 0];
    const removed = [];
    const OFFS = [3, -3, 3 * SIZE, -3 * SIZE, 6, -6, 6 * SIZE, -6 * SIZE];
    for (let li = 0; li < layers.length; li++) {
      const L = layers[li];
      let present = 0, absent = 0;
      if (L.test === 'exact') {
        // near-solid guide pixels: when the layer was visible each channel must lie between
        // G·a (paint was black) and G·a + 255(1 − a) (paint was white)
        for (let i = 0; i < n; i += 3) {
          const a = L.get(i, G);
          if (a < 0.85 || cover(i)) continue;
          const span = 255 * (1 - a);
          let d = 0;
          for (let c = 0; c < 3; c++) {
            const lo = G[c] * a, v = rgb[i * 3 + c];
            d += v < lo ? lo - v : v > lo + span ? v - lo - span : 0;
          }
          if (d <= 12) present++; else absent++;
        }
      } else {
        // compare pixels with nearby pixels the layer covers less: the paint itself is usually smooth there
        for (let i = SIZE * 8; i < n - SIZE * 8; i += 5) {
          const a = L.get(i, G);
          if (a < 0.15 || cover(i)) continue;
          for (const off of OFFS) {
            const j = i + off;
            const aj = L.get(j, Gj);
            if (a - aj < 0.15 || cover(j) || Math.abs(D[i * 4 + 3] - D[j * 4 + 3]) > 25) continue;
            // if present: (C_i - G a_i)/(1 - a_i) == (C_j - G a_j)/(1 - a_j); if absent: C_i == C_j
            let ep = 0, ea = 0, step = 0;
            for (let c = 0; c < 3; c++) {
              const pj = (rgb[j * 3 + c] - Gj[c] * aj) / (1 - aj);
              const withL = G[c] * a + pj * (1 - a);
              ep += Math.abs(rgb[i * 3 + c] - withL);
              ea += Math.abs(rgb[i * 3 + c] - rgb[j * 3 + c]);
              step += Math.abs(withL - rgb[j * 3 + c]);
            }
            if (step < 30) continue;
            if (ep < ea && ep < 30) present++;
            else if (ea < ep && ea < 30) absent++;
            break;
          }
        }
      }
      const votes = present + absent;
      const isPresent = votes >= 150 && present / votes > 0.6;
      stats['guide_' + L.name] = votes ? +(present / votes).toFixed(3) + ' of ' + votes : null;
      if (!isPresent) continue;
      L.removed = true;
      removed.push(L.label);
      for (let i = 0; i < n; i++) {
        const a = L.get(i, G);
        if (a <= 0 || holes[i]) continue;
        if (a >= 0.86) { holes[i] = 1; continue; }
        for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.max(0, Math.min(255, Math.round((rgb[i * 3 + c] - G[c] * a) / (1 - a))));
      }
    }
    if (removed.length) {
      let h = 0;
      for (let i = 0; i < n; i++) h += holes[i];
      progress('Repainting under the guides');
      inpaint(rgb, holes, (i) => D[i * 4 + 3] < 20, SIZE);
      // details sat under the guides: put them back where the guides were solid
      for (let i = 0; i < n; i++) {
        if (!holes[i]) continue;
        const a = D[i * 4 + 3] / 255;
        if (a > 0) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(D[i * 4 + c] * a + rgb[i * 3 + c] * (1 - a));
      }
      stats.repaintedPixels = h;
      fixes.push({ code: 'guides', text: `Guides were left visible (${removed.join(', ')}): removed` + (h ? `, ${pct(h / n)} of the sheet repainted from its surroundings` : '') });
    }
  }

  // 3. Details: they belong on top of the paint.
  progress('Checking the details layer');
  let match = 0, tot = 0;
  for (let i = 0; i < n; i += 3) {
    if (D[i * 4 + 3] !== 255 || (Z[i] & 0x80) || holes[i]) continue;
    tot++;
    if (Math.abs(rgb[i * 3] - D[i * 4]) <= 12 && Math.abs(rgb[i * 3 + 1] - D[i * 4 + 1]) <= 12 && Math.abs(rgb[i * 3 + 2] - D[i * 4 + 2]) <= 12) match++;
  }
  stats.detailsVisible = tot ? match / tot : 1;
  let detailsApplied = false;
  const resharpen = opt.forceDetails && stats.detailsVisible >= 0.5 && stats.detailsVisible < 0.98;
  const sourced = img.sourced || null;
  if (sourced && opt.restoreDetails) {
    // a livery rebuilt from another aircraft's textures already has its own doors, panel lines and markings:
    // NVAN's would double them a few centimetres apart. NVAN's details go only where nothing came from the
    // livery, and where they are solid NVAN-only surfaces (the stabiliser fairing, the light and glass swatches).
    const solid = solidDetails(kit, sheetId, D);
    let laid = 0;
    for (let i = 0; i < n; i++) {
      const a = D[i * 4 + 3];
      if (!a || (sourced[i] && !solid[i])) continue;
      const t = a / 255;
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(D[i * 4 + c] * t + rgb[i * 3 + c] * (1 - t));
      laid++;
    }
    detailsApplied = laid > 0;
    if (laid) fixes.push({ code: 'details', text: "Kept the livery's own doors and markings; NVAN's DETAILS layer laid only where the livery has none" });
  } else if (opt.restoreDetails && (stats.detailsVisible < 0.5 || resharpen)) {
    for (let i = 0; i < n; i++) {
      const a = D[i * 4 + 3];
      if (!a) continue;
      const t = a / 255;
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(D[i * 4 + c] * t + rgb[i * 3 + c] * (1 - t));
    }
    detailsApplied = true;
    fixes.push({ code: 'details', text: resharpen ? 'Details were soft after resizing: laid the crisp DETAILS layer back on top'
      : 'The DETAILS layer (doors, panels, markings) was hidden or painted over: put back on top' });
  } else if (stats.detailsVisible < 0.5) {
    warnings.push({ code: 'details', text: 'The DETAILS layer seems hidden or painted over; doors and markings may be missing' });
  }

  // 4. Stencil markings: light on dark paint, like NVAN's own example livery.
  if (opt.stencils !== 'original') {
    let comps = kit.markingComponents.get(sheetId);
    if (!comps) {
      const m = new Uint8Array(n);
      for (let i = 0; i < n; i++) m[i] = Z[i] & 0x80 ? 1 : 0;
      comps = connectedComponents(m, SIZE);
      kit.markingComponents.set(sheetId, comps);
    }
    // the paint behind each marking
    const bgs = [];
    let weightDark = 0, weightAll = 0;
    for (const c of comps) {
      let s = 0, k = 0;
      for (let y = Math.max(0, c.y0 - 6); y <= Math.min(SIZE - 1, c.y1 + 6); y++) for (let x = Math.max(0, c.x0 - 6); x <= Math.min(SIZE - 1, c.x1 + 6); x++) {
        const i = y * SIZE + x;
        if (D[i * 4 + 3]) continue;
        s += LUMA(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]); k++;
      }
      const lum = k ? s / k : 255;
      bgs.push(lum);
      weightAll += c.pixels.length;
      if (lum < 140) weightDark += c.pixels.length;
    }
    const lighten = opt.stencils === 'light' || (opt.stencils === 'auto' && comps.length && weightDark / weightAll > 0.5);
    stats.stencilsOnDark = weightAll ? weightDark / weightAll : 0;
    if (lighten) {
      const L = index.markingLight;
      let changed = 0;
      for (const c of comps) {
        // only markings that still show their original colour
        let d = 0, k = 0;
        for (const i of c.pixels) {
          if (D[i * 4 + 3] < 200) continue;
          d += Math.abs(rgb[i * 3] - D[i * 4]) + Math.abs(rgb[i * 3 + 1] - D[i * 4 + 1]) + Math.abs(rgb[i * 3 + 2] - D[i * 4 + 2]); k++;
        }
        if (k && d / k / 3 > 20) continue;
        for (const i of c.pixels) {
          const t = D[i * 4 + 3] / 255;
          for (let ch = 0; ch < 3; ch++) rgb[i * 3 + ch] = Math.max(0, Math.min(255, Math.round(rgb[i * 3 + ch] + t * (L[ch] - D[i * 4 + ch]))));
        }
        changed++;
      }
      if (changed) fixes.push({ code: 'stencils', text: `${changed} red and black stencil markings turned light so they show on the dark paint` });
    }
  }

  // 5. Checks: logos in keep-clear areas, painted registration, untouched sheet.
  progress('Checking keep-clear areas');
  let keepComps = kit.keepComponents.get(sheetId);
  if (!keepComps) {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = (Z[i] & 3) === 2 ? 1 : 0;
    keepComps = connectedComponents(m, SIZE).filter((c) => c.pixels.length > 200);
    kit.keepComponents.set(sheetId, keepComps);
  }
  const keepHits = new Map();
  const crossedZones = [];
  stats.keepClear = [];
  for (const c of keepComps) {
    // edges in the paint that the white aircraft does not have; a paint boundary crossing the
    // area gives a thin line of them, lettering or a logo gives many in every direction
    let e = 0, k = 0, ex = 0, ey = 0;
    for (const i of c.pixels) {
      const x = i % SIZE, y = (i / SIZE) | 0;
      if (x < 1 || y < 1 || x >= SIZE - 1 || y >= SIZE - 1 || D[i * 4 + 3] > 0) continue;
      k++;
      if (blankEdge(W, D, i) >= 30) continue;
      let gx = 0, gy = 0;
      for (let ch = 0; ch < 3; ch++) {
        gx = Math.max(gx, Math.abs(rgb[(i + 1) * 3 + ch] - rgb[(i - 1) * 3 + ch]));
        gy = Math.max(gy, Math.abs(rgb[(i + SIZE) * 3 + ch] - rgb[(i - SIZE) * 3 + ch]));
      }
      if (gx + gy > 90) { e++; if (gx > 45) ex++; if (gy > 45) ey++; }
    }
    if (!k) continue;
    const ratio = e / k;
    // lettering has edges both ways; a single straight or curved boundary mostly one way
    const mixed = Math.min(ex, ey) / Math.max(1, Math.max(ex, ey));
    stats.keepClear.push([+(ratio.toFixed(3)), +(mixed.toFixed(2))]);
    if (e < 25) continue;
    const dense = ratio > 0.12 && mixed > 0.35 && e > 150;
    const area = areaAt(sheet, (c.x0 + c.x1) >> 1, (c.y0 + c.y1) >> 1);
    const key = area ? area.name : 'the sheet';
    const h = keepHits.get(key) || { crossed: 0, dense: 0 };
    h.crossed++; if (dense) h.dense++;
    keepHits.set(key, h);
    crossedZones.push({ rect: [c.x0, c.y0, c.x1 - c.x0 + 1, c.y1 - c.y0 + 1], dense });
  }
  for (const [area, h] of keepHits) {
    if (h.dense) warnings.push({ code: 'keepclear', text: `Busy lettering or a logo crosses ${h.dense === 1 ? 'a keep-clear area' : h.dense + ' keep-clear areas'} on ${area}: windows, doors and sensors cut through it in the sim` });
    else info.push({ code: 'keepclear', text: `Paint edges cross ${h.crossed === 1 ? 'a keep-clear area' : h.crossed + ' keep-clear areas'} on ${area}: fine for stripes, but keep logos and lettering off them` });
  }
  let changedPx = 0;
  for (let i = 0; i < n; i += 4) {
    if ((Z[i] & 3) === 0) continue;
    const a = D[i * 4 + 3] / 255;
    let diff = 0;
    for (let c = 0; c < 3; c++) diff += Math.abs(rgb[i * 3 + c] - (D[i * 4 + c] * a + W[i * 3 + c] * (1 - a)));
    if (diff > 30) changedPx++;
  }
  const regHits = [];
  if (sheet.registration) {
    for (const [rx, ry, rw, rh] of sheet.registration) {
      let e = 0;
      for (let y = ry; y < ry + rh; y += 2) for (let x = rx; x < rx + rw; x += 2) {
        const i = y * SIZE + x;
        if (D[i * 4 + 3] > 0) continue;
        if (edge(rgb, i, 3, SIZE) > 120 && blankEdge(W, D, i) < 30) e++;
      }
      regHits.push(e);
    }
    stats.registrationEdges = regHits;
  }
  stats.changedFraction = changedPx / (n / 4);
  if (stats.changedFraction < 0.002) info.push({ code: 'blank', text: 'Nothing painted on this sheet: it will replace the NVAN look with plain white. Leave it out to keep the NVAN look' });

  return { rgb, report: { fixes, warnings, info, stats, detailsApplied, crossedZones } };
}

// edge strength of the blank template (white aircraft + details) at pixel i
function blankEdge(W, D, i) {
  const v = (j, c) => { const a = D[j * 4 + 3] / 255; return D[j * 4 + c] * a + W[j * 3 + c] * (1 - a); };
  let m = 0;
  for (let c = 0; c < 3; c++) {
    m = Math.max(m, Math.abs(v(i + 1, c) - v(i - 1, c)) + Math.abs(v(i + SIZE, c) - v(i - SIZE, c)));
  }
  return m;
}

function edge(buf, i, ch, size) {
  let m = 0;
  for (let c = 0; c < 3; c++) {
    const gx = Math.abs(buf[(i + 1) * ch + c] - buf[(i - 1) * ch + c]);
    const gy = Math.abs(buf[(i + size) * ch + c] - buf[(i - size) * ch + c]);
    m = Math.max(m, gx + gy);
  }
  return m;
}

function pct(f) {
  if (f < 0.001) return 'under 0.1%';
  return (f * 100 < 10 ? (f * 100).toFixed(1) : Math.round(f * 100)) + '%';
}

/** Downscale an RGB 4096² buffer to an RGBA preview of `size` px (box filter). */
export function previewRGBA(rgb, size = 1024, srcSize = SIZE) {
  const f = srcSize / size;
  const out = new Uint8ClampedArray(size * size * 4);
  const nn = f * f;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < f; j++) {
      const row = (y * f + j) * srcSize;
      for (let i = 0; i < f; i++) {
        const s = (row + x * f + i) * 3;
        r += rgb[s]; g += rgb[s + 1]; b += rgb[s + 2];
      }
    }
    const d = (y * size + x) * 4;
    out[d] = r / nn; out[d + 1] = g / nn; out[d + 2] = b / nn; out[d + 3] = 255;
  }
  return out;
}
