// Liveries made for other MSFS A320s, converted onto the NVAN sheets.
//
// A Fenix A320 livery or an Asobo (MSFS default) A320neo livery is a package of DDS textures laid out for
// that aircraft's own 3D model. Each layout here says how to rebuild NVAN sheets from those textures:
//  - map:  a lookup baked from the NVAN model (app/remap/<layout>/<sheet>.map.gz). For each texel of a
//          1024² grid over the NVAN sheet it holds which source texture to read and where (uint16 × 3:
//          source + 1 or 0 for none, u · 65535, v · 65535). See tools/remap/README.md for how they were made.
//  - tint: the sheet's paintable area takes one colour read from the source (wings and engines, which
//          liveries rarely do more than colour).
import { SIZE } from './kit.js';
import { decodeDDS, isDDS } from './dds.js';
import { decodePNG, toRGBA, isPNG } from './png.js';

const FENIX_WING = { source: 'A32X_WING_ALBD', rects: [[0.27, 0.47, 0.04, 0.04], [0.30, 0.57, 0.04, 0.04], [0.35, 0.76, 0.04, 0.04]] };
const FENIX_COWL = { source: 'A320_CFM_COWLING_ALBD', rects: [[0.08, 0.04, 0.04, 0.04], [0.28, 0.06, 0.04, 0.04], [0.68, 0.04, 0.04, 0.04], [0.28, 0.49, 0.04, 0.04], [0.78, 0.49, 0.04, 0.04]] };
const ASOBO_WING = { source: 'A320NEO_AIRFRAME_WINGS_ALBD', rects: null };
const ASOBO_COWL = { source: 'A320NEO_AIRFRAME_ENGINES_ALBD', rects: [[0.02, 0.47, 0.30, 0.10], [0.36, 0.47, 0.30, 0.10], [0.02, 0.73, 0.30, 0.10]] };

// NVAN's fuselage sheet stacks four strips, each running crown (top) to keel (bottom), with nothing between
// them: a strip's crown edge and the keel edge of the strip above meet on one line (v 921.5, 1843.0 and 2764.0 px).
// The lookup map is coarser than the sheet, so the rows nearest a line can take the paint of the strip on the
// other side of it: a hairline of keel colour along the crown, or of crown colour along the keel, wherever the
// two differ. Each row is given back the paint of the strip it lies on; a row the line cuts takes half of each.
export const FUSELAGE_SEAMS = [921.5, 1843.0, 2764.0];

/** Puts right the rows beside each seam line that a `res`² lookup map filled from the strip on the other side. */
export function fixSeams(image, seams, res) {
  const { data, sourced } = image;
  const f = res / SIZE, row = SIZE * 4;
  for (const b of seams) {
    // which strip the map read a row from: the one its map texel's centre lies on
    const keelRead = (r) => (Math.min(res - 1, Math.max(0, Math.round((r + 0.5) * f - 0.5))) + 0.5) / f < b;
    const rows = [];
    for (let r = Math.floor(b) - 6; r <= Math.floor(b) + 6; r++) rows.push(r);
    const keelSrc = Math.max(...rows.filter((r) => r + 1 <= b && keelRead(r)));
    const crownSrc = Math.min(...rows.filter((r) => r >= b && !keelRead(r)));
    const copy = (r, src) => {
      data.copyWithin(r * row, src * row, (src + 1) * row);
      if (sourced) sourced.copyWithin(r * SIZE, src * SIZE, (src + 1) * SIZE);
    };
    for (const r of rows) {
      const keel = r + 1 <= b, crown = r >= b;
      if (keel && !keelRead(r)) copy(r, keelSrc);
      else if (crown && keelRead(r)) copy(r, crownSrc);
      else if (!keel && !crown) {
        for (let i = 0; i < row; i++) data[r * row + i] = (data[keelSrc * row + i] + data[crownSrc * row + i] + 1) >> 1;
        if (sourced) for (let x = 0; x < SIZE; x++) sourced[r * SIZE + x] = sourced[keelSrc * SIZE + x] | sourced[crownSrc * SIZE + x];
      }
    }
  }
  return image;
}

export const LAYOUTS = [
  {
    id: 'fenix-a320',
    label: 'Fenix A320',
    detect: ['A320_FUSE_1_ALBD', 'A320_TAIL_ALBD'],
    engine: 'a320_engines_cfm',
    registrationPaint: 'painted',
    sheets: [
      { id: 'a320_fuselage', map: 'a320_fuselage.map.gz', sources: ['A320_FUSE_1_ALBD', 'A320_FUSE_2_ALBD', 'A320_FUSE_3_ALBD'], seams: FUSELAGE_SEAMS },
      { id: 'a320_tail', map: 'a320_tail.map.gz', sources: [null, null, null, 'A320_TAIL_ALBD'], rest: FENIX_WING },
      { id: 'a320_wings', tint: FENIX_WING },
      { id: 'a320_engines_cfm', tint: FENIX_COWL },
      { id: 'a320_engines_iae', tint: FENIX_COWL, alsoFor: true },
      { id: 'a320_engines_leap', tint: FENIX_COWL, alsoFor: true },
    ],
    notes: [],
  },
  {
    id: 'asobo-a320neo',
    label: 'MSFS A320neo (Asobo)',
    detect: ['A320NEO_AIRFRAME_FUSELAGE_ALBD'],
    engine: 'a320_engines_leap',
    sheets: [
      { id: 'a320_tail', map: 'a320_tail.map.gz', sources: ['A320NEO_AIRFRAME_FUSELAGE_ALBD'], rest: ASOBO_WING },
      { id: 'a320_wings', tint: ASOBO_WING },
      { id: 'a320_engines_leap', tint: ASOBO_COWL },
      { id: 'a320_engines_cfm', tint: ASOBO_COWL, alsoFor: true },
      { id: 'a320_engines_iae', tint: ASOBO_COWL, alsoFor: true },
    ],
    notes: [
      'The MSFS A320neo cuts its fuselage into many small pieces whose 3D model is not published, so the fuselage cannot be carried over: paint a320_fuselage on the NVAN template, or drop it in with this livery.',
    ],
  },
];

/** The texture name a file stands for: A320_FUSE_1_ALBD.PNG.DDS -> A320_FUSE_1_ALBD */
export function textureKey(path) {
  return path.split('/').pop().replace(/(\.(png|dds|ktx2?|tif|tga))+$/i, '').toUpperCase();
}

/** Which layout a folder of textures is, or null. names: texture keys present. */
export function detectLayout(names) {
  const set = new Set(names);
  return LAYOUTS.find((l) => l.detect.every((n) => set.has(n))) || null;
}

/** Reads the SELCAL some aircraft.cfg files carry (Fenix: fnx_selcal_code). */
export function selcalFromCfg(text) {
  const m = String(text).match(/^\s*[a-z_]*selcal[a-z_]*\s*=\s*"?([A-Za-z]{2}-?[A-Za-z]{2})"?/mi);
  return m ? m[1].toUpperCase() : '';
}

// ------------------------------------------------------------------ sources

/** Decodes a texture to RGBA at no more than 4096², reducing big DDS while decoding. */
export async function decodeSource(bytes, decodeOther) {
  let img;
  if (isDDS(bytes)) img = decodeDDS(bytes, { maxSize: SIZE });
  else if (isPNG(bytes)) img = toRGBA(await decodePNG(bytes));
  else img = await decodeOther(bytes);
  if (img.width === 1 && img.height === 1) return null; // MSFS placeholder
  return img;
}

/** Median colour of the source in the given rects (fractions of the texture), or its most common colour. */
export function sampleColour(img, rects) {
  const { width: w, height: h, data } = img;
  const r = [], g = [], b = [];
  if (rects) {
    for (const [x0, y0, rw, rh] of rects) {
      const X0 = Math.floor(x0 * w), Y0 = Math.floor(y0 * h), X1 = Math.ceil((x0 + rw) * w), Y1 = Math.ceil((y0 + rh) * h);
      const step = Math.max(1, Math.floor((X1 - X0) / 64));
      for (let y = Y0; y < Y1; y += step) for (let x = X0; x < X1; x += step) {
        const i = (y * w + x) * 4; r.push(data[i]); g.push(data[i + 1]); b.push(data[i + 2]);
      }
    }
    const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
    return [med(r), med(g), med(b)];
  }
  const counts = new Map();
  const step = Math.max(1, Math.floor(w * h / 200000));
  for (let i = 0; i < w * h; i += step) {
    const k = ((data[i * 4] >> 4) << 8) | ((data[i * 4 + 1] >> 4) << 4) | (data[i * 4 + 2] >> 4);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  let best = 0, bk = 0;
  for (const [k, c] of counts) if (c > best) { best = c; bk = k; }
  for (let i = 0; i < w * h; i += step) {
    const k = ((data[i * 4] >> 4) << 8) | ((data[i * 4 + 1] >> 4) << 4) | (data[i * 4 + 2] >> 4);
    if (k === bk) { r.push(data[i * 4]); g.push(data[i * 4 + 1]); b.push(data[i * 4 + 2]); }
  }
  const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  return [med(r), med(g), med(b)];
}

// ------------------------------------------------------------------ building a sheet

export async function inflate(bytes) {
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** map bytes (uint16 LE × 3 per texel) -> { res, idx, u, v } */
export function parseMap(raw) {
  const n = raw.length / 6;
  const res = Math.round(Math.sqrt(n));
  if (res * res !== n) throw new Error('Damaged lookup map');
  const all = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const idx = new Uint8Array(n), u = new Float32Array(n), v = new Float32Array(n);
  for (let i = 0; i < n; i++) { idx[i] = all[i * 3]; u[i] = all[i * 3 + 1] / 65535; v[i] = all[i * 3 + 2] / 65535; }
  return { res, idx, u, v };
}

function sampleBilinear(src, u, v, out, o) {
  const S = src.width, d = src.data;
  let x = u * S - 0.5, y = v * S - 0.5;
  if (x < 0) x = 0; if (y < 0) y = 0;
  if (x > S - 1.001) x = S - 1.001; if (y > S - 1.001) y = S - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const i00 = (y0 * S + x0) * 4, i01 = i00 + 4, i10 = i00 + S * 4, i11 = i10 + 4;
  for (let c = 0; c < 3; c++) {
    out[o + c] = (d[i00 + c] * (1 - fx) + d[i01 + c] * fx) * (1 - fy) + (d[i10 + c] * (1 - fx) + d[i11 + c] * fx) * fy + 0.5;
  }
}

/**
 * Builds an RGBA sheet at 4096² from a lookup map: texels the map covers read their source,
 * the rest keep the NVAN white aircraft (or the `rest` colour where the template is paintable).
 * `sourced` marks the pixels read from the livery's own textures (1), which carry its own markings.
 */
export function applyMap(map, sources, white, zones, restColour) {
  const { res, idx, u, v } = map;
  const out = new Uint8Array(SIZE * SIZE * 4);
  const sourced = new Uint8Array(SIZE * SIZE);
  const f = res / SIZE;
  // neighbours of one piece are ~2-17 px apart in a 4096 source; seams between pieces jump hundreds
  const tol = 24 / 4096;
  for (let y = 0; y < SIZE; y++) {
    const fyv = (y + 0.5) * f - 0.5;
    const y0 = Math.min(res - 2, Math.max(0, Math.floor(fyv)));
    const fy = Math.min(1, Math.max(0, fyv - y0));
    const ny = Math.min(res - 1, Math.max(0, Math.round(fyv)));
    for (let x = 0; x < SIZE; x++) {
      const fxv = (x + 0.5) * f - 0.5;
      const x0 = Math.min(res - 2, Math.max(0, Math.floor(fxv)));
      const fx = Math.min(1, Math.max(0, fxv - x0));
      const nx = Math.min(res - 1, Math.max(0, Math.round(fxv)));
      const o = (y * SIZE + x) * 4;
      out[o + 3] = 255;
      const a = y0 * res + x0, b = a + 1, c = a + res, d = c + 1;
      const k = idx[a];
      let si = idx[ny * res + nx], uu = u[ny * res + nx], vv = v[ny * res + nx];
      if (k && idx[b] === k && idx[c] === k && idx[d] === k
        && Math.abs(u[b] - u[a]) < tol && Math.abs(u[c] - u[a]) < tol && Math.abs(u[d] - u[a]) < tol
        && Math.abs(v[b] - v[a]) < tol && Math.abs(v[c] - v[a]) < tol && Math.abs(v[d] - v[a]) < tol) {
        si = k;
        uu = (u[a] * (1 - fx) + u[b] * fx) * (1 - fy) + (u[c] * (1 - fx) + u[d] * fx) * fy;
        vv = (v[a] * (1 - fx) + v[b] * fx) * (1 - fy) + (v[c] * (1 - fx) + v[d] * fx) * fy;
      }
      const src = si ? sources[si - 1] : null;
      if (src) { sampleBilinear(src, uu, vv, out, o); sourced[y * SIZE + x] = 1; continue; }
      const p = y * SIZE + x;
      if (restColour && isPaint(zones.data[p])) { tintPixel(white.data, p, restColour, out, o); continue; }
      out[o] = white.data[p * 3]; out[o + 1] = white.data[p * 3 + 1]; out[o + 2] = white.data[p * 3 + 2];
    }
  }
  return { width: SIZE, height: SIZE, channels: 4, data: out, sourced };
}

const isPaint = (z) => (z & 3) === 1 || (z & 3) === 2;

function tintPixel(W, p, colour, out, o) {
  // the white aircraft is ~246 where it is plain paint; keep its shading on top of the colour
  for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, Math.round(colour[c] * Math.min(1.04, W[p * 3 + c] / 246)));
}

/** A sheet whose paintable area takes one colour. */
export function tintSheet(white, zones, colour) {
  const out = new Uint8Array(SIZE * SIZE * 4);
  for (let p = 0; p < SIZE * SIZE; p++) {
    const o = p * 4;
    out[o + 3] = 255;
    if (isPaint(zones.data[p])) tintPixel(white.data, p, colour, out, o);
    else { out[o] = white.data[p * 3]; out[o + 1] = white.data[p * 3 + 1]; out[o + 2] = white.data[p * 3 + 2]; }
  }
  return { width: SIZE, height: SIZE, channels: 4, data: out };
}

/**
 * Plans the NVAN sheets for a detected package.
 * getSource(key) -> Promise<RGBA image | null>; loadMap(layoutId, file) -> Promise<Uint8Array (gzip)>.
 * Returns [{ sheetId, label, build(kit, progress) -> Promise<{ image, notes }> }]; a rebuilt image carries
 * `sourced` (see applyMap) so the converter keeps the livery's own markings there.
 */
export function planSheets(layout, getSource, loadMap) {
  const mapCache = new Map();
  const getMap = (file) => {
    if (!mapCache.has(file)) mapCache.set(file, loadMap(layout.id, file).then(inflate).then(parseMap));
    return mapCache.get(file);
  };
  const colourOf = async (t, notes) => {
    const img = await getSource(t.source);
    if (!img) { notes.push(`${t.source} is not in the livery: used the NVAN white`); return null; }
    return sampleColour(img, t.rects);
  };
  return layout.sheets.map((s) => ({
    sheetId: s.id,
    keys: [...(s.sources || []), s.tint && s.tint.source, s.rest && s.rest.source].filter(Boolean),
    alsoFor: !!s.alsoFor,
    async build(kit, progress = () => {}) {
      const notes = [];
      progress('Reading template layers');
      const white = await kit.layer(s.id, 'white');
      const zones = await kit.layer(s.id, 'zones');
      if (s.tint) {
        progress(`Reading ${s.tint.source}`);
        const colour = await colourOf(s.tint, notes);
        if (colour) notes.push(`Coloured rgb(${colour.join(', ')}) from ${s.tint.source}`);
        return { image: colour ? tintSheet(white, zones, colour) : tintSheet(white, zones, [246, 246, 246]), notes };
      }
      progress('Loading the lookup map');
      const map = await getMap(s.map);
      const sources = [];
      for (const key of s.sources) {
        if (!key) { sources.push(null); continue; }
        progress(`Reading ${key}`);
        const img = await getSource(key);
        if (!img) notes.push(`${key} is not in the livery: those parts keep the NVAN white`);
        sources.push(img);
      }
      const rest = s.rest ? await colourOf(s.rest, notes) : null;
      progress(`Rebuilding from the ${layout.label} layout`);
      const image = applyMap(map, sources, white, zones, rest);
      if (s.seams) fixSeams(image, s.seams, map.res);
      notes.push(`Rebuilt from the ${layout.label} textures ${s.sources.filter(Boolean).join(', ')}`);
      return { image, notes };
    },
  }));
}
