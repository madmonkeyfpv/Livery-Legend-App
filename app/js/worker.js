// Background worker: unpacks what was dropped, groups it into liveries, converts every sheet
// and builds the download. The page only shows what this reports.
import { createKit, SHEETS, sheetById, SIZE } from './kit.js';
import { prepare, convertPrepared } from './pipeline.js';
import { previewRGBA, DEFAULT_OPTIONS } from './convert.js';
import { encodePNG } from './png.js';
import { readZip, writeZip, isZip } from './zip.js';
import { IMAGE_EXT } from './decode.js';
import { parseLenientJSON, fromJSON, fromCfg, buildJSON, checkMeta, safeFileName, randomSelcal } from './meta.js';

const kitBase = new URL('../kit/', import.meta.url);
const kit = createKit(async (name) => {
  const r = await fetch(new URL(name, kitBase));
  if (!r.ok) throw new Error('Could not load the paint kit file ' + name);
  return new Uint8Array(await r.arrayBuffer());
});

const liveries = new Map(); // id -> { id, name, meta, items: Map }
let seq = 0;
let queue = Promise.resolve();
const post = (type, data, transfer) => self.postMessage({ type, ...data }, transfer || []);

self.onmessage = (e) => {
  const msg = e.data;
  const job = async () => {
    try {
      if (msg.type === 'add') await addFiles(msg.files, msg.options);
      else if (msg.type === 'reprocess') await reprocess(msg.liveryId, msg.itemId, msg.patch, msg.options);
      else if (msg.type === 'export') await exportLivery(msg.liveryId, msg.meta, msg.req);
      else if (msg.type === 'file') await exportFile(msg.liveryId, msg.itemId, msg.req);
      else if (msg.type === 'removeItem') { liveries.get(msg.liveryId)?.items.delete(msg.itemId); }
      else if (msg.type === 'removeLivery') { liveries.delete(msg.liveryId); }
      else if (msg.type === 'demo') await demo(msg.broken, msg.options);
      else if (msg.type === 'addItem') await addItem(msg.liveryId, msg.files, msg.sheetId, msg.options);
    } catch (err) {
      post('error', { text: err && err.message ? err.message : String(err), req: msg.req });
    }
  };
  if (msg.type === 'removeItem' || msg.type === 'removeLivery') job();
  else queue = queue.then(job);
};

// ------------------------------------------------------------------ input

/** files: [{ path, blob }] -> flat list of { path, size, read() } with ZIPs opened (twice deep). */
async function expand(files) {
  const out = [];
  const visit = async (path, size, read, depth, blob) => {
    const lower = path.toLowerCase();
    if (lower.endsWith('.zip') && depth < 3) {
      const z = blob || new Blob([await read()]);
      let entries;
      try { entries = await readZip(z); } catch (err) { post('note', { text: `${path}: ${err.message}` }); return; }
      const base = path.replace(/\.zip$/i, '');
      for (const en of entries) {
        if (/(^|\/)(__MACOSX|\.DS_Store)/.test(en.name)) continue;
        await visit(base + '/' + en.name, en.size, en.read, depth + 1, null);
      }
      return;
    }
    out.push({ path, size, read });
  };
  for (const f of files) {
    await visit(f.path || f.blob.name, f.blob.size, async () => new Uint8Array(await f.blob.arrayBuffer()), 0, f.blob);
  }
  return out;
}

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => p.split('/').pop();

function group(entries) {
  const images = entries.filter((e) => IMAGE_EXT.test(e.path) && !/(^|\/)(thumbnail|thumbnail_small)\.(jpe?g|png)$/i.test(e.path));
  const jsons = entries.filter((e) => /\.json$/i.test(e.path) && !/(manifest|layout)\.json$/i.test(e.path));
  const cfgs = entries.filter((e) => /(aircraft|livery)\.cfg$/i.test(e.path));
  const skipped = entries.filter((e) => !images.includes(e) && !jsons.includes(e) && !cfgs.includes(e)).map((e) => e.path);
  const dirs = new Map();
  for (const im of images) {
    const d = dirOf(im.path);
    if (!dirs.has(d)) dirs.set(d, []);
    dirs.get(d).push(im);
  }
  // nearest metadata at or above a folder
  const nearest = (list, d) => {
    let best = null;
    for (const e of list) {
      const ed = dirOf(e.path);
      if ((d === ed || d.startsWith(ed ? ed + '/' : '')) && (!best || ed.length > dirOf(best.path).length)) best = e;
    }
    return best;
  };
  const groups = [];
  for (const [d, ims] of dirs) {
    groups.push({ dir: d, images: ims, json: nearest(jsons.filter((j) => /nvan/i.test(j.path)), d) || nearest(jsons, d), cfg: nearest(cfgs, d) });
  }
  // a folder of metadata without pictures is still worth reporting
  if (!groups.length && jsons.length) groups.push({ dir: dirOf(jsons[0].path), images: [], json: jsons[0], cfg: nearest(cfgs, dirOf(jsons[0].path)) });
  return { groups, skipped };
}

async function addFiles(files, options) {
  post('busy', { text: 'Unpacking' });
  const entries = await expand(files);
  const { groups, skipped } = group(entries);
  if (!groups.length) {
    post('error', { text: 'No pictures or livery files found in what was dropped' + (skipped.length ? ` (${skipped.slice(0, 4).map(baseOf).join(', ')}${skipped.length > 4 ? '…' : ''})` : '') });
    post('idle', {});
    return;
  }
  for (const g of groups) await addGroup(g, options);
  post('idle', {});
}

async function addGroup(g, options, preset) {
  const id = 'L' + ++seq;
  const meta = { name: '', registration: '', selcal: '', registrationPaint: '' };
  const sources = [];
  if (g.cfg) {
    try { Object.assign(meta, fromCfg(new TextDecoder().decode(await g.cfg.read()))); sources.push(baseOf(g.cfg.path)); } catch { /* ignore */ }
  }
  if (g.json) {
    try { Object.assign(meta, fromJSON(parseLenientJSON(new TextDecoder().decode(await g.json.read())))); sources.push(baseOf(g.json.path)); }
    catch (err) { post('note', { text: `${baseOf(g.json.path)} is not valid JSON (${err.message}); fill in the details by hand` }); }
  }
  const folderName = baseOf(g.dir) || '';
  if (!meta.name && folderName && !/^(texture|textures|png|export|livery|liveries)$/i.test(folderName)) meta.name = folderName.replace(/[_]+/g, ' ');
  Object.assign(meta, preset || {});
  const generated = !meta.selcal;
  if (generated) meta.selcal = randomSelcal();
  const L = { id, meta, items: new Map(), sources, selcalGenerated: generated };
  liveries.set(id, L);
  post('livery', { id, meta, sources, selcalGenerated: generated, dir: g.dir });
  for (const im of g.images) {
    const itemId = 'I' + ++seq;
    const item = { id: itemId, path: im.path, name: baseOf(im.path), size: im.size, read: im.read, sheetId: null, status: 'waiting' };
    L.items.set(itemId, item);
    post('item', { liveryId: id, item: publicItem(item) });
  }
  for (const item of L.items.values()) await runItem(L, item, {}, options);
  resolveDuplicates(L);
}

async function addItem(liveryId, files, sheetId, options) {
  const L = liveries.get(liveryId);
  if (!L) return;
  const entries = (await expand(files)).filter((e) => IMAGE_EXT.test(e.path));
  for (const im of entries) {
    const itemId = 'I' + ++seq;
    const item = { id: itemId, path: im.path, name: baseOf(im.path), size: im.size, read: im.read, sheetId: null, status: 'waiting', forceSheet: entries.length === 1 ? sheetId : null };
    L.items.set(itemId, item);
    post('item', { liveryId, item: publicItem(item) });
    await runItem(L, item, {}, options);
  }
  resolveDuplicates(L);
  post('idle', {});
}

function publicItem(it) {
  return {
    id: it.id, path: it.path, name: it.name, size: it.size, sheetId: it.sheetId, status: it.status, identity: it.identity,
    report: it.report, error: it.error, outputSize: it.png ? it.png.length : 0, source: it.source, duplicateOf: it.duplicateOf || null,
  };
}

async function runItem(L, item, patch = {}, options = DEFAULT_OPTIONS) {
  item.status = 'working';
  post('item', { liveryId: L.id, item: publicItem(item) });
  const progress = (text) => post('progress', { liveryId: L.id, itemId: item.id, text });
  try {
    const bytes = await item.read();
    const prep = await prepare(item.name, bytes, kit, { forceSheet: patch.sheetId || item.forceSheet || null, forceOrientation: patch.orientation || item.forceOrientation || null }, progress);
    if (patch.sheetId) item.forceSheet = patch.sheetId;
    if (patch.orientation) item.forceOrientation = patch.orientation;
    item.source = prep.source;
    item.identity = prep.identity;
    if (!prep.sheetId) {
      item.status = 'unknown';
      item.sheetId = null;
      item.png = null;
      const before = await toPreviewBlob(previewFromRGBA(prep.image, 512), 512);
      post('item', { liveryId: L.id, item: publicItem(item), before });
      return;
    }
    item.sheetId = prep.sheetId;
    const before = await toPreviewBlob(previewFromRGBA(prep.image, 1024), 1024);
    const res = await convertPrepared(prep, kit, options, progress);
    prep.image = null;
    progress('Writing PNG');
    item.png = await encodePNG({ width: SIZE, height: SIZE, channels: 3, data: res.rgb });
    item.report = res.report;
    item.status = 'done';
    const prevSize = item.sheetId === 'a320_fuselage' ? 2048 : 1024;
    const after = await toPreviewBlob(previewRGBA(res.rgb, prevSize), prevSize);
    post('item', { liveryId: L.id, item: publicItem(item), before, after, previewSize: prevSize });
  } catch (err) {
    item.status = 'error';
    item.error = err && err.message ? err.message : String(err);
    post('item', { liveryId: L.id, item: publicItem(item) });
  } finally {
    kit.release();
  }
}

function resolveDuplicates(L) {
  const bySheet = new Map();
  const rank = (it) => ({ high: 3, user: 4, medium: 2, low: 1 })[it.identity?.confidence] || 0;
  for (const it of L.items.values()) {
    it.duplicateOf = null;
    if (it.status !== 'done') continue;
    const other = bySheet.get(it.sheetId);
    if (!other) { bySheet.set(it.sheetId, it); continue; }
    const [keep, drop] = rank(it) > rank(other) ? [it, other] : [other, it];
    bySheet.set(it.sheetId, keep);
    drop.duplicateOf = keep.id;
  }
  for (const it of L.items.values()) post('item', { liveryId: L.id, item: publicItem(it) });
}

async function reprocess(liveryId, itemId, patch, options) {
  const L = liveries.get(liveryId);
  if (!L) return;
  const targets = itemId ? [L.items.get(itemId)] : [...L.items.values()];
  for (const it of targets) if (it) await runItem(L, it, patch || {}, options);
  resolveDuplicates(L);
  post('idle', {});
}

// ------------------------------------------------------------------ previews

function previewFromRGBA(img, size) {
  const f = img.width / size;
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const s = (Math.floor((y + 0.5) * f) * img.width + Math.floor((x + 0.5) * f)) * 4;
    const d = (y * size + x) * 4;
    out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2]; out[d + 3] = img.data[s + 3];
  }
  return out;
}

async function toPreviewBlob(rgba, size) {
  const c = new OffscreenCanvas(size, size);
  c.getContext('2d').putImageData(new ImageData(rgba, size, size), 0, 0);
  try { return await c.convertToBlob({ type: 'image/webp', quality: 0.9 }); }
  catch { return c.convertToBlob({ type: 'image/png' }); }
}

// ------------------------------------------------------------------ output

function chosenItems(L) {
  const list = [];
  for (const it of L.items.values()) if (it.status === 'done' && !it.duplicateOf && !it.excluded) list.push(it);
  list.sort((a, b) => SHEETS.findIndex((s) => s.id === a.sheetId) - SHEETS.findIndex((s) => s.id === b.sheetId));
  return list;
}

async function exportLivery(liveryId, metaIn, req) {
  const L = liveries.get(liveryId);
  if (!L) throw new Error('That livery is gone');
  const chk = checkMeta(metaIn);
  if (!chk.ok) { post('exported', { req, error: Object.values(chk.errors).join('. ') }); return; }
  const items = chosenItems(L).filter((it) => !(metaIn.exclude || []).includes(it.id));
  if (!items.length) { post('exported', { req, error: 'No sheets to export yet' }); return; }
  const files = items.map((it) => ({ name: it.sheetId + '.png', data: it.png }));
  const json = buildJSON({ ...chk.meta, registrationPaint: metaIn.registrationPaint });
  files.push({ name: 'nvan-livery.json', data: new TextEncoder().encode(json), compress: true });
  const zip = await writeZip(files);
  post('exported', { req, blob: zip, fileName: safeFileName(chk.meta.name) + '.zip', json, files: files.map((f) => ({ name: f.name, size: f.data.length })) });
}

async function exportFile(liveryId, itemId, req) {
  const L = liveries.get(liveryId);
  const it = L && L.items.get(itemId);
  if (!it || !it.png) throw new Error('That sheet is not ready');
  post('file', { req, blob: new Blob([it.png], { type: 'image/png' }), fileName: it.sheetId + '.png' });
}

// ------------------------------------------------------------------ the kit's example livery

async function demo(broken, options) {
  post('busy', { text: 'Loading the example' });
  const names = SHEETS.map((s) => s.id);
  const fetchBytes = async (n) => new Uint8Array(await (await fetch(new URL('example/' + n, kitBase))).arrayBuffer());
  const entries = [];
  for (const n of names) {
    let bytes = await fetchBytes(n + '.png');
    let path = 'ACME Airlines/' + n + '.png';
    if (broken) path = brokenName(n, path);
    entries.push({ path, size: bytes.length, read: async () => bytes });
  }
  const json = await fetchBytes('nvan-livery.json');
  entries.push({ path: 'ACME Airlines/nvan-livery.json', size: json.length, read: async () => json });
  if (broken) await breakExample(entries);
  const { groups } = group(entries);
  for (const g of groups) await addGroup(g, options);
  post('idle', {});
}

function brokenName(n, path) {
  return {
    a320_tail: 'ACME Airlines/tail FINAL.png',
    a320_wings: 'ACME Airlines/IMG_2231.png',
    a320_fuselage: 'ACME Airlines/a320_fuselage.png',
  }[n] || path;
}

// Makes the classic export mistakes on purpose, so the repairs can be seen working.
async function breakExample(entries) {
  const { decodePNG, toRGBA } = await import('./png.js');
  const { resample } = await import('./convert.js');
  for (const e of entries) {
    if (!/\.png$/.test(e.path)) continue;
    const bytes = await e.read();
    if (e.path.includes('tail FINAL')) {
      // guides left visible
      const img = toRGBA(await decodePNG(bytes));
      await overlayGuides(img, 'a320_tail');
      const png = await encodePNG({ ...img, channels: 4 });
      e.read = async () => png;
    } else if (e.path.includes('IMG_2231')) {
      // flipped and renamed
      const img = toRGBA(await decodePNG(bytes));
      const w = img.width, h = img.height, row = w * 4;
      const out = new Uint8Array(img.data.length);
      for (let y = 0; y < h; y++) out.set(img.data.subarray((h - 1 - y) * row, (h - y) * row), y * row);
      const png = await encodePNG({ width: w, height: h, channels: 4, data: out });
      e.read = async () => png;
    } else if (e.path.includes('fuselage')) {
      // exported at half size
      const img = resample(toRGBA(await decodePNG(bytes)), 2048);
      const png = await encodePNG(img);
      e.read = async () => png;
    }
  }
  kit.release();
}

async function overlayGuides(img, sheet) {
  const idx = await kit.index();
  const d = img.data, n = img.width * img.height;
  const over = (i, r, g, b, a) => {
    if (!a) return;
    const t = a / 255;
    d[i * 4] = Math.round(r * t + d[i * 4] * (1 - t)); d[i * 4 + 1] = Math.round(g * t + d[i * 4 + 1] * (1 - t)); d[i * 4 + 2] = Math.round(b * t + d[i * 4 + 2] * (1 - t));
  };
  const gs = await kit.layer(sheet, 'g-shading'), gk = await kit.layer(sheet, 'g-keep'), go = await kit.layer(sheet, 'g-outlines'), gn = await kit.layer(sheet, 'g-names');
  for (let i = 0; i < n; i++) {
    over(i, 0, 0, 0, gs.data[i]);
    const k = gk.data[i];
    if (k) { const c = k === 1 ? idx.keepRed : idx.keepGrey; over(i, c[0], c[1], c[2], c[3]); }
    over(i, go.data[i * 4], go.data[i * 4 + 1], go.data[i * 4 + 2], go.data[i * 4 + 3]);
    over(i, gn.data[i * 4], gn.data[i * 4 + 1], gn.data[i * 4 + 2], gn.data[i * 4 + 3]);
  }
}

post('ready', { sheets: SHEETS.map((s) => ({ id: s.id, label: s.label })) });
