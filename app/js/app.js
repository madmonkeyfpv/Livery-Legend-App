// The page: drop handling, the livery workspace, the sheet viewer and the downloads.
import { SHEETS, sheetById } from './kit.js';
import { ORIENTATIONS } from './convert.js';
import { checkMeta, buildJSON, randomSelcal, safeFileName } from './meta.js';
import { drawProfile } from './profile.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

const state = {
  liveries: new Map(), // id -> { id, meta, sources, items: Map(itemId -> view), exclude: Set }
  current: null,
  side: 'left',
  engine: null,
  options: loadOptions(),
  busy: '',
};

function loadOptions() {
  const def = { removeGuides: true, restoreDetails: true, stencils: 'auto' };
  try { return { ...def, ...JSON.parse(localStorage.getItem('ll-options') || '{}') }; } catch { return def; }
}
function saveOptions() { try { localStorage.setItem('ll-options', JSON.stringify(state.options)); } catch { /* private mode */ } }

// ------------------------------------------------------------------ worker

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let reqSeq = 0;
const pending = new Map();
const call = (type, data = {}) => new Promise((resolve) => {
  const req = ++reqSeq;
  pending.set(req, resolve);
  worker.postMessage({ type, req, ...data });
});

worker.onmessage = (e) => {
  const m = e.data;
  if (m.req && pending.has(m.req) && (m.type === 'exported' || m.type === 'file' || m.type === 'error')) {
    pending.get(m.req)(m);
    pending.delete(m.req);
    if (m.type !== 'error') return;
  }
  switch (m.type) {
    case 'ready': break;
    case 'busy': setStatus(m.text + '…'); break;
    case 'idle': setStatus(''); break;
    case 'note': toast(m.text); break;
    case 'error': setStatus(''); toast(m.text, true); break;
    case 'livery': {
      state.liveries.set(m.id, { id: m.id, meta: { ...m.meta }, sources: m.sources, selcalGenerated: m.selcalGenerated, items: new Map(), exclude: new Set() });
      state.current = m.id;
      showWork();
      render();
      break;
    }
    case 'item': {
      const L = state.liveries.get(m.liveryId);
      if (!L) return;
      const prev = L.items.get(m.item.id) || {};
      const v = { ...prev, ...m.item, progress: m.item.status === 'working' ? prev.progress : '' };
      if (m.before) { if (prev.beforeURL) URL.revokeObjectURL(prev.beforeURL); v.beforeURL = URL.createObjectURL(m.before); }
      if (m.after) { if (prev.afterURL) URL.revokeObjectURL(prev.afterURL); v.afterURL = URL.createObjectURL(m.after); v.previewSize = m.previewSize; }
      if (m.item.status !== 'done') { if (!m.after && m.item.status !== 'working') { v.afterURL = m.item.status === 'unknown' ? null : v.afterURL; } }
      L.items.set(m.item.id, v);
      if (m.liveryId === state.current) { scheduleRender(); if (viewer.itemId === m.item.id) openViewer(m.item.id, true); }
      break;
    }
    case 'progress': {
      const L = state.liveries.get(m.liveryId);
      const v = L && L.items.get(m.itemId);
      if (v) { v.progress = m.text; const el = document.querySelector(`[data-busy="${m.itemId}"]`); if (el) el.textContent = m.text + '…'; }
      break;
    }
  }
};
worker.onerror = (e) => toast('The converter stopped: ' + (e.message || 'unknown error'), true);

// ------------------------------------------------------------------ status

let toastTimer;
function setStatus(text) { state.busy = text; $('status').textContent = text; }
function toast(text, bad) {
  const el = $('status');
  el.textContent = text;
  el.style.color = bad ? 'var(--bad)' : '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.textContent = state.busy; el.style.color = ''; }, 7000);
}

// ------------------------------------------------------------------ input

async function filesFromDrop(dt) {
  const out = [];
  const entries = [...dt.items].map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
  if (!entries.length) return [...dt.files].map((f) => ({ path: f.name, blob: f }));
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ path: prefix + file.name, blob: file });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        for (const c of batch) await walk(c, prefix + entry.name + '/');
      } while (batch.length);
    }
  };
  for (const en of entries) await walk(en, '');
  return out;
}

function addFiles(files) {
  if (!files.length) return;
  setStatus('Reading ' + (files.length === 1 ? files[0].path : files.length + ' files') + '…');
  worker.postMessage({ type: 'add', files, options: state.options });
}

let dragDepth = 0;
addEventListener('dragenter', (e) => { if ([...e.dataTransfer.types].includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const target = e.target.closest && e.target.closest('[data-slot]');
  const files = await filesFromDrop(e.dataTransfer);
  if (target && state.current) addToSlot(target.dataset.slot, files);
  else addFiles(files);
});
$('pick-files').addEventListener('change', (e) => { addFiles([...e.target.files].map((f) => ({ path: f.name, blob: f }))); e.target.value = ''; });
$('pick-folder').addEventListener('change', (e) => { addFiles([...e.target.files].map((f) => ({ path: f.webkitRelativePath || f.name, blob: f }))); e.target.value = ''; });
$('demo').addEventListener('click', () => { setStatus('Loading the example…'); worker.postMessage({ type: 'demo', broken: false, options: state.options }); });
$('demo-broken').addEventListener('click', () => { setStatus('Loading the example…'); worker.postMessage({ type: 'demo', broken: true, options: state.options }); });

function addToSlot(sheetId, files) {
  setStatus('Adding ' + sheetById(sheetId).label + '…');
  worker.postMessage({ type: 'addItem', liveryId: state.current, files, sheetId, options: state.options });
}

// ------------------------------------------------------------------ rendering

function showWork() {
  $('work').hidden = false;
  $('stage').classList.add('has');
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

function cur() { return state.liveries.get(state.current); }

/** The item that fills each sheet slot: done, not a duplicate. */
function slotItems(L) {
  const map = {};
  for (const v of L.items.values()) {
    if (!v.sheetId || v.duplicateOf) continue;
    if (v.status === 'done' || v.status === 'working' || v.status === 'error') {
      if (!map[v.sheetId] || map[v.sheetId].status !== 'done') map[v.sheetId] = v;
    }
  }
  return map;
}

function render() {
  const L = cur();
  renderLiveries();
  if (!L) { $('work').hidden = true; $('stage').classList.remove('has'); drawPlane(); return; }
  const slots = slotItems(L);
  $('intro').querySelector('h1').textContent = L.meta.name || 'Your livery';
  $('sheets').innerHTML = SHEETS.map((s) => sheetCard(s, slots[s.id], L)).join('');
  const extras = [...L.items.values()].filter((v) => !v.sheetId || v.duplicateOf || (v.status === 'error' && !slots[v.sheetId]));
  $('extras').innerHTML = extras.length ? `<h2 style="margin-top:24px">Not used</h2>` + extras.map((v) => extraRow(v)).join('') : '';
  const done = SHEETS.filter((s) => slots[s.id] && slots[s.id].status === 'done' && !L.exclude.has(slots[s.id].id));
  const engines = done.filter((s) => s.id.includes('engines'));
  $('coverage').textContent = done.length
    ? `${done.length} of 6 sheets ready.` + (engines.length && engines.length < 3 ? ` Engines painted for ${engines.map((s) => s.label.replace('Engines ', '')).join(' and ')} only: aircraft with the other engines keep the NVAN look there.` : '') + (done.length < 6 ? ' Sheets you leave out keep the NVAN look.' : '')
    : 'Converting…';
  fillForm(L);
  renderFiles(L, done.map((s) => slots[s.id]));
  if (!state.engine || !slots[state.engine]) state.engine = (engines[0] && engines[0].id) || 'a320_engines_cfm';
  document.querySelectorAll('[data-engine]').forEach((b) => b.classList.toggle('on', b.dataset.engine === state.engine));
  drawPlane();
}

function renderLiveries() {
  const nav = $('liveries');
  if (state.liveries.size < 2) { nav.innerHTML = ''; return; }
  nav.innerHTML = [...state.liveries.values()].map((L) => `<span class="chip ${L.id === state.current ? 'on' : ''}" data-livery="${L.id}" role="button" tabindex="0">${esc(L.meta.name || 'Untitled livery')}<button class="x" type="button" data-remove-livery="${L.id}" aria-label="Remove ${esc(L.meta.name || 'livery')}">×</button></span>`).join('');
}

function sheetCard(s, v, L) {
  if (!v) {
    return `<article class="sheet missing" data-slot="${s.id}">
      <button class="thumb" type="button" data-pick-slot="${s.id}" aria-label="Add the ${esc(s.label)} sheet"><img src="kit/${s.id}.blank-1k.png" alt=""></button>
      <div class="body"><div class="name">${esc(s.label)} <small>${s.numbers}</small></div>
      <div class="src">Not painted: keeps the NVAN look</div>
      <label class="btn small add" for="slot-${s.id}">Add picture</label><input id="slot-${s.id}" type="file" hidden data-slot-input="${s.id}" accept=".png,.psd,.psb,.kra,.ora,.tga,.dds,.jpg,.jpeg,.webp,.bmp"></div></article>`;
  }
  const r = v.report || { fixes: [], warnings: [], info: [] };
  let tags = '';
  if (v.status === 'error') tags = `<span class="tag bad">${esc(v.error)}</span>`;
  else if (v.status === 'done') {
    if (r.warnings.length) tags += `<span class="tag warn">${r.warnings.length} to check</span>`;
    if (r.fixes.length) tags += `<span class="tag fix">${r.fixes.length} fixed</span>`;
    if (!r.warnings.length && !r.fixes.length) tags += `<span class="tag ok">Ready as it was</span>`;
  }
  const excluded = L.exclude.has(v.id);
  const img = v.afterURL || v.beforeURL;
  return `<article class="sheet ${excluded ? 'missing' : ''}" data-slot="${s.id}">
    <button class="thumb" type="button" data-open="${v.id}" aria-label="Open ${esc(s.label)}">${img ? `<img src="${img}" alt="">` : ''}${v.status === 'working' || v.status === 'waiting' ? `<span class="busy" data-busy="${v.id}">${esc(v.progress || 'Waiting')}…</span>` : ''}</button>
    <div class="body"><div class="name">${esc(s.label)} <small>${s.numbers}</small></div>
    <div class="src">${esc(v.path)}${v.outputSize ? ' · ' + fmtSize(v.outputSize) : ''}</div>
    <div>${tags}</div>
    ${v.status === 'done' ? `<label class="check" style="display:flex;gap:8px;font-size:14px"><input type="checkbox" data-include="${v.id}" ${excluded ? '' : 'checked'}> Include in the livery</label>` : ''}
    </div></article>`;
}

function extraRow(v) {
  const why = v.duplicateOf ? `Another picture is already the ${esc(sheetById(v.sheetId).label)} sheet`
    : v.status === 'unknown' ? 'Not recognised as a paint kit sheet'
      : v.status === 'error' ? esc(v.error) : v.status === 'working' ? esc(v.progress || 'Working') + '…' : 'Waiting…';
  return `<div class="extra">${v.beforeURL ? `<img src="${v.beforeURL}" alt="">` : ''}<div class="what"><b>${esc(v.path)}</b><br><small>${why}</small></div>
    <label class="sr" for="assign-${v.id}" style="font-weight:600">Use as</label>
    <select id="assign-${v.id}" data-assign="${v.id}"><option value="">Not used</option>${SHEETS.map((s) => `<option value="${s.id}">${esc(s.label)}</option>`).join('')}</select></div>`;
}

function fillForm(L) {
  const f = { 'f-name': L.meta.name, 'f-reg': L.meta.registration, 'f-selcal': L.meta.selcal };
  for (const [id, val] of Object.entries(f)) if (document.activeElement !== $(id)) $(id).value = val || '';
  $('f-painted').checked = L.meta.registrationPaint === 'painted';
  validate(L);
  $('o-guides').checked = state.options.removeGuides;
  $('o-details').checked = state.options.restoreDetails;
  $('o-stencils').value = state.options.stencils;
}

function validate(L) {
  const chk = checkMeta(L.meta);
  const set = (id, field, help) => {
    const el = $(id);
    const t = chk.errors[field] || chk.warnings[field] || help || '';
    el.textContent = t;
    el.className = 'msg' + (chk.errors[field] ? ' bad' : chk.warnings[field] ? ' warn' : '');
  };
  set('m-name', 'name');
  set('m-reg', 'registration');
  set('m-selcal', 'selcal', L.selcalGenerated ? 'Made up for you; change it if your airline has one' : '');
  // a painted registration is usually spotted on the sheets
  const slots = slotItems(L);
  const fus = slots.a320_fuselage && slots.a320_fuselage.report;
  const regEdges = fus && fus.stats && fus.stats.registrationEdges;
  const looksPainted = regEdges && Math.max(...regEdges) > 150;
  $('m-painted').textContent = L.meta.registrationPaint === 'painted' ? 'NVAN will not add a registration.'
    : looksPainted ? 'Lettering found where NVAN puts the registration: tick this if it is your painted registration.' : 'Otherwise NVAN adds it for you.';
  $('m-painted').className = 'msg' + (L.meta.registrationPaint !== 'painted' && looksPainted ? ' warn' : '');
  const ready = [...L.items.values()].some((v) => v.status === 'done' && !v.duplicateOf && !L.exclude.has(v.id));
  $('export').disabled = !chk.ok || !ready;
  $('export-each').disabled = !chk.ok || !ready;
  return chk;
}

function renderFiles(L, items) {
  const chk = checkMeta(L.meta);
  const rows = items.map((v) => `<li><span>${v.sheetId}.png</span><span>${fmtSize(v.outputSize)}</span></li>`);
  if (chk.ok) rows.push(`<li><span>nvan-livery.json</span><span>${buildJSON({ ...chk.meta, registrationPaint: L.meta.registrationPaint }).length} B</span></li>`);
  $('files').innerHTML = rows.join('');
}

// ------------------------------------------------------------------ the side view

const imgCache = new Map();
function loadImg(url) {
  if (!imgCache.has(url)) imgCache.set(url, new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = url; }));
  return imgCache.get(url);
}
let drawToken = 0;
async function drawPlane() {
  const token = ++drawToken;
  const L = cur();
  const slots = L ? slotItems(L) : {};
  const want = ['a320_fuselage', 'a320_tail', 'a320_wings', state.engine || 'a320_engines_cfm'];
  const images = {}, zones = {};
  for (const id of want) {
    const v = slots[id];
    const url = v && v.status === 'done' && v.afterURL && !L.exclude.has(v.id) ? v.afterURL : `kit/${id}.blank-1k.png`;
    images[id] = await loadImg(url);
    zones[id] = await loadImg(`kit/${id}.zones.png`);
  }
  if (token !== drawToken) return;
  const c = $('profile');
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  drawProfile(c, images, { side: state.side, engine: state.engine || 'a320_engines_cfm', dark, zones });
}
document.querySelectorAll('[data-side]').forEach((b) => b.addEventListener('click', () => {
  state.side = b.dataset.side;
  document.querySelectorAll('[data-side]').forEach((x) => x.classList.toggle('on', x === b));
  drawPlane();
}));
document.querySelectorAll('[data-engine]').forEach((b) => b.addEventListener('click', () => {
  state.engine = b.dataset.engine;
  document.querySelectorAll('[data-engine]').forEach((x) => x.classList.toggle('on', x === b));
  drawPlane();
}));

// ------------------------------------------------------------------ workspace events

document.addEventListener('click', (e) => {
  const t = e.target;
  const open = t.closest('[data-open]');
  if (open) { openViewer(open.dataset.open); return; }
  const rm = t.closest('[data-remove-livery]');
  if (rm) {
    e.stopPropagation();
    const id = rm.dataset.removeLivery;
    state.liveries.delete(id);
    worker.postMessage({ type: 'removeLivery', liveryId: id });
    if (state.current === id) state.current = [...state.liveries.keys()].pop() || null;
    render();
    return;
  }
  const chip = t.closest('[data-livery]');
  if (chip) { state.current = chip.dataset.livery; render(); return; }
  const pick = t.closest('[data-pick-slot]');
  if (pick) $('slot-' + pick.dataset.pickSlot).click();
});
document.addEventListener('change', (e) => {
  const t = e.target;
  const L = cur();
  if (!L) return;
  if (t.dataset.slotInput) { addToSlot(t.dataset.slotInput, [...t.files].map((f) => ({ path: f.name, blob: f }))); t.value = ''; }
  else if (t.dataset.include) { if (t.checked) L.exclude.delete(t.dataset.include); else L.exclude.add(t.dataset.include); render(); }
  else if (t.dataset.assign !== undefined && t.dataset.assign) {
    if (t.value) { setStatus('Converting…'); worker.postMessage({ type: 'reprocess', liveryId: L.id, itemId: t.dataset.assign, patch: { sheetId: t.value }, options: state.options }); }
  }
});

for (const [id, key] of [['f-name', 'name'], ['f-reg', 'registration'], ['f-selcal', 'selcal']]) {
  $(id).addEventListener('input', () => {
    const L = cur();
    if (!L) return;
    L.meta[key] = $(id).value;
    if (key === 'selcal') L.selcalGenerated = false;
    if (key === 'name') { $('intro').querySelector('h1').textContent = L.meta.name || 'Your livery'; renderLiveries(); }
    validate(L);
    renderFiles(L, SHEETS.map((s) => slotItems(L)[s.id]).filter((v) => v && v.status === 'done' && !L.exclude.has(v.id)));
  });
  $(id).addEventListener('change', () => {
    const L = cur();
    if (!L) return;
    const chk = checkMeta(L.meta);
    if (key !== 'name' && !chk.errors[key]) { L.meta[key] = chk.meta[key]; $(id).value = chk.meta[key]; validate(L); }
  });
}
$('f-painted').addEventListener('change', () => { const L = cur(); if (!L) return; L.meta.registrationPaint = $('f-painted').checked ? 'painted' : ''; validate(L); render(); });
$('dice').addEventListener('click', () => { const L = cur(); if (!L) return; L.meta.selcal = randomSelcal(); L.selcalGenerated = false; $('f-selcal').value = L.meta.selcal; validate(L); });
$('meta').addEventListener('submit', (e) => e.preventDefault());

function optionChanged() {
  state.options = { removeGuides: $('o-guides').checked, restoreDetails: $('o-details').checked, stencils: $('o-stencils').value };
  saveOptions();
  const L = cur();
  if (L) { setStatus('Converting again…'); worker.postMessage({ type: 'reprocess', liveryId: L.id, itemId: null, options: state.options }); }
}
for (const id of ['o-guides', 'o-details', 'o-stencils']) $(id).addEventListener('change', optionChanged);

// ------------------------------------------------------------------ downloads

// Inside Claude the page saves through the downloads capability; on its own (a local server or
// the desktop app) a plain download link works.
const downloadsReady = (async () => {
  try { return window.claude && window.claude.use ? await window.claude.use('downloads') : null; } catch { return null; }
})();

async function saveFile(blob, fileName) {
  const downloads = await downloadsReady;
  if (downloads) {
    try { await downloads.save({ filename: fileName, data: blob }); return true; }
    catch (err) {
      const code = err && err.code;
      if (code === 'declined') return false;
      if (code === 'rate_limited') { toast('A save is already waiting for you to confirm', true); return false; }
      if (code === 'host_unavailable') { toast('This app cannot save files: open Livery Legend in a browser or on a computer', true); return false; }
      if (!['unavailable', 'not_granted', 'capability_disabled', 'capability_removed'].includes(code)) { toast('Could not save ' + fileName + ': ' + ((err && (err.message || err.code)) || err), true); return false; }
    }
  }
  if (window.claude) {
    // inside Claude's viewer, which blocks plain downloads, without the downloads capability
    toast('Saving files is not available in this view. Open Livery Legend in Claude on your computer to download.', true);
    return false;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

function exportMeta(L) {
  return { ...L.meta, exclude: [...L.exclude] };
}

$('export').addEventListener('click', async () => {
  const L = cur();
  if (!L) return;
  setStatus('Packing the ZIP…');
  const r = await call('export', { liveryId: L.id, meta: exportMeta(L) });
  setStatus('');
  if (r.error) { toast(r.error, true); return; }
  if (await saveFile(r.blob, r.fileName)) toast(`${r.fileName}: ${r.files.length} files, ${fmtSize(r.blob.size)}`);
});
$('export-each').addEventListener('click', async () => {
  const L = cur();
  if (!L) return;
  const slots = slotItems(L);
  for (const s of SHEETS) {
    const v = slots[s.id];
    if (!v || v.status !== 'done' || L.exclude.has(v.id)) continue;
    const r = await call('file', { liveryId: L.id, itemId: v.id });
    if (r.blob && !(await saveFile(r.blob, r.fileName))) return;
  }
  const chk = checkMeta(L.meta);
  await saveFile(new Blob([buildJSON({ ...chk.meta, registrationPaint: L.meta.registrationPaint })], { type: 'application/json' }), 'nvan-livery.json');
});
$('copy-json').addEventListener('click', async () => {
  const L = cur();
  if (!L) return;
  const chk = checkMeta(L.meta);
  if (!chk.ok) { toast(Object.values(chk.errors)[0], true); return; }
  try { await navigator.clipboard.writeText(buildJSON({ ...chk.meta, registrationPaint: L.meta.registrationPaint })); toast('nvan-livery.json copied'); }
  catch { toast('Copying is blocked here', true); }
});

// ------------------------------------------------------------------ viewer

const viewer = { itemId: null, show: 'after', zoom: 1, x: 0, y: 0, img: null, guides: null };
$('v-orient').innerHTML = ORIENTATIONS.map((o) => `<option value="${o.id}">${o.id === 'none' ? 'As dropped' : 'It was ' + o.label}</option>`).join('');
$('v-sheet').innerHTML = SHEETS.map((s) => `<option value="${s.id}">${esc(s.label)} sheet</option>`).join('');

async function openViewer(itemId, refresh) {
  const L = cur();
  const v = L && L.items.get(itemId);
  if (!v) return;
  viewer.itemId = itemId;
  if (!refresh) { viewer.zoom = 1; viewer.x = 0; viewer.y = 0; viewer.show = v.afterURL ? 'after' : 'before'; }
  $('v-title').textContent = (v.sheetId ? sheetById(v.sheetId).label : 'Picture') + ' · ' + v.path;
  $('v-sheet').value = v.sheetId || '';
  $('v-orient').value = 'none';
  const r = v.report || { fixes: [], warnings: [], info: [] };
  const li = (cls, list) => list.map((x) => `<li class="tag ${cls}">${esc(x.text)}</li>`).join('');
  $('v-report').innerHTML = v.status === 'error' ? `<li class="tag bad">${esc(v.error)}</li>`
    : li('warn', r.warnings) + li('fix', r.fixes) + li('', r.info) || '<li class="tag ok">Already met the spec: nothing to fix</li>';
  $('v-download').disabled = v.status !== 'done';
  document.querySelectorAll('[data-show]').forEach((b) => b.classList.toggle('on', b.dataset.show === viewer.show));
  if (!$('viewer').open) $('viewer').showModal();
  await loadViewerImages();
  drawViewer();
}

async function loadViewerImages() {
  const L = cur();
  const v = L.items.get(viewer.itemId);
  viewer.img = await loadImg(viewer.show === 'after' && v.afterURL ? v.afterURL : v.beforeURL || v.afterURL);
  viewer.guides = $('v-guides').checked && v.sheetId ? await loadImg(`kit/${v.sheetId}.guides-2k.png`) : null;
}

function drawViewer() {
  const c = $('v-canvas');
  const box = $('v-wrap').getBoundingClientRect();
  const px = Math.round(Math.min(box.width, box.height || box.width) * devicePixelRatio) || 900;
  if (c.width !== px) { c.width = px; c.height = px; }
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1c2b2d';
  ctx.fillRect(0, 0, c.width, c.height);
  const s = c.width * viewer.zoom;
  const ox = c.width / 2 - s / 2 + viewer.x * devicePixelRatio, oy = c.height / 2 - s / 2 + viewer.y * devicePixelRatio;
  ctx.imageSmoothingQuality = 'high';
  if (viewer.img) ctx.drawImage(viewer.img, ox, oy, s, s);
  if (viewer.guides) ctx.drawImage(viewer.guides, ox, oy, s, s);
  const L = cur();
  const v = L && L.items.get(viewer.itemId);
  const zones = v && v.report && v.report.crossedZones;
  if ($('v-zones').checked && zones && viewer.show === 'after') {
    ctx.lineWidth = Math.max(2, devicePixelRatio * 2);
    for (const z of zones) {
      ctx.strokeStyle = z.dense ? '#ff5a4f' : '#ffd23f';
      const k = s / 4096;
      ctx.strokeRect(ox + z.rect[0] * k - 3, oy + z.rect[1] * k - 3, z.rect[2] * k + 6, z.rect[3] * k + 6);
    }
  }
}

$('v-close').addEventListener('click', () => { $('viewer').close(); });
$('viewer').addEventListener('close', () => { viewer.itemId = null; });
document.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', async () => {
  viewer.show = b.dataset.show;
  document.querySelectorAll('[data-show]').forEach((x) => x.classList.toggle('on', x === b));
  await loadViewerImages(); drawViewer();
}));
$('v-guides').addEventListener('change', async () => { await loadViewerImages(); drawViewer(); });
$('v-zones').addEventListener('change', drawViewer);
$('v-sheet').addEventListener('change', () => {
  const L = cur();
  setStatus('Converting…');
  worker.postMessage({ type: 'reprocess', liveryId: L.id, itemId: viewer.itemId, patch: { sheetId: $('v-sheet').value }, options: state.options });
});
$('v-orient').addEventListener('change', () => {
  const L = cur();
  const v = L.items.get(viewer.itemId);
  setStatus('Converting…');
  worker.postMessage({ type: 'reprocess', liveryId: L.id, itemId: viewer.itemId, patch: { sheetId: v.sheetId, orientation: $('v-orient').value }, options: state.options });
});
$('v-download').addEventListener('click', async () => {
  const L = cur();
  const r = await call('file', { liveryId: L.id, itemId: viewer.itemId });
  if (r.blob) await saveFile(r.blob, r.fileName);
});
const wrap = $('v-wrap');
wrap.addEventListener('wheel', (e) => {
  e.preventDefault();
  const f = Math.exp(-e.deltaY * 0.0015);
  const nz = Math.min(16, Math.max(1, viewer.zoom * f));
  const box = wrap.getBoundingClientRect();
  const mx = e.clientX - box.left - box.width / 2, my = e.clientY - box.top - box.height / 2;
  viewer.x = mx - (mx - viewer.x) * (nz / viewer.zoom);
  viewer.y = my - (my - viewer.y) * (nz / viewer.zoom);
  viewer.zoom = nz;
  if (nz === 1) { viewer.x = 0; viewer.y = 0; }
  drawViewer();
}, { passive: false });
let drag = null;
wrap.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, vx: viewer.x, vy: viewer.y }; wrap.setPointerCapture(e.pointerId); });
wrap.addEventListener('pointermove', (e) => { if (!drag) return; viewer.x = drag.vx + e.clientX - drag.x; viewer.y = drag.vy + e.clientY - drag.y; drawViewer(); });
wrap.addEventListener('pointerup', () => { drag = null; });
wrap.addEventListener('dblclick', () => { viewer.zoom = viewer.zoom > 1 ? 1 : 4; viewer.x = 0; viewer.y = 0; drawViewer(); });
addEventListener('resize', () => { if ($('viewer').open) drawViewer(); drawPlane(); });

drawPlane();
