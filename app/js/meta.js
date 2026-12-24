// nvan-livery.json: reading (leniently, from any source a livery might carry), checking and writing.

// SELCAL tones: A-S without I, N and O. Each pair is written in alphabetical order and no tone repeats.
export const SELCAL_LETTERS = 'ABCDEFGHJKLMPQRS';

export function normaliseSelcal(input) {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (!raw) return { value: '', ok: true, empty: true };
  if (raw.length !== 4) return { value: raw, ok: false, error: 'A SELCAL is four letters, like AB-CD' };
  const bad = [...raw].filter((c) => !SELCAL_LETTERS.includes(c));
  if (bad.length) return { value: raw, ok: false, error: `${[...new Set(bad)].join(', ')} ${bad.length > 1 ? 'are' : 'is'} not a SELCAL tone (I, N, O and T–Z are not used)` };
  if (new Set(raw).size !== 4) return { value: raw, ok: false, error: 'A SELCAL uses four different letters' };
  const p1 = [raw[0], raw[1]].sort().join(''), p2 = [raw[2], raw[3]].sort().join('');
  const value = `${p1}-${p2}`;
  const reordered = value.replace('-', '') !== raw;
  return { value, ok: true, reordered };
}

export function randomSelcal(rand = Math.random) {
  const pool = SELCAL_LETTERS.split('');
  const pick = () => pool.splice(Math.floor(rand() * pool.length), 1)[0];
  const a = [pick(), pick()].sort().join(''), b = [pick(), pick()].sort().join('');
  return `${a}-${b}`;
}

export function normaliseRegistration(input) {
  const value = String(input || '').toUpperCase().trim().replace(/\s+/g, '');
  if (!value) return { value, ok: false, error: 'Add the registration, like EC-ABC' };
  if (!/^[A-Z0-9-]+$/.test(value)) return { value, ok: false, error: 'Use letters, digits and a dash only' };
  if (value.length < 3 || value.length > 10) return { value, ok: false, error: 'A registration is 3 to 10 characters' };
  // US registrations have no dash (N123AB); most others have one after the country prefix.
  const warn = !value.includes('-') && !/^N[0-9]/.test(value) && !/^(JA|HL|B|UK|RA)/.test(value) ? 'Most registrations have a dash after the country prefix, like G-ABCD' : null;
  return { value, ok: true, warn };
}

/** Parses JSON that people typed by hand: comments, trailing commas, BOM, single quotes. */
export function parseLenientJSON(text) {
  let t = String(text).replace(/^\uFEFF/, '');
  try { return JSON.parse(t); } catch { /* fall through */ }
  t = t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
  t = t.replace(/,\s*([}\]])/g, '$1');
  t = t.replace(/'([^'\\]*)'/g, '"$1"');
  t = t.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
  return JSON.parse(t);
}

/** Reads metadata from a nvan-livery.json-like object, accepting common alternative keys. */
export function fromJSON(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const get = (...keys) => {
    for (const k of Object.keys(obj)) if (keys.includes(k.toLowerCase().replace(/[^a-z]/g, ''))) return obj[k];
    return undefined;
  };
  const out = {};
  const name = get('name', 'title', 'livery', 'liveryname', 'airline', 'operator');
  const reg = get('registration', 'reg', 'tail', 'tailnumber', 'atcid', 'callsign');
  const selcal = get('selcal');
  const paint = get('registrationpaint', 'regpaint');
  if (typeof name === 'string') out.name = name.trim();
  if (typeof reg === 'string') out.registration = reg.trim();
  if (typeof selcal === 'string') out.selcal = selcal.trim();
  if (typeof paint === 'string') out.registrationPaint = paint.trim().toLowerCase();
  else if (paint === true) out.registrationPaint = 'painted';
  return out;
}

/** MSFS aircraft.cfg / livery.cfg: [FLTSIM.0] title=, atc_id=, ui_variation=, atc_airline= */
export function fromCfg(text) {
  const out = {};
  const val = (k) => {
    const m = String(text).match(new RegExp(`^\\s*${k}\\s*=\\s*"?([^"\\r\\n;]*)"?`, 'mi'));
    return m ? m[1].trim() : '';
  };
  const ui = val('ui_variation'), title = val('title'), airline = val('atc_airline'), id = val('atc_id');
  if (ui || airline || title) out.name = ui || airline || title;
  if (id) out.registration = id;
  return out;
}

/** The file NVAN reads, in the same layout as the kit's example. */
export function buildJSON(meta) {
  const o = { name: meta.name.trim(), registration: meta.registration };
  if (meta.selcal) o.selcal = meta.selcal;
  if (meta.registrationPaint === 'painted') o.registrationPaint = 'painted';
  return JSON.stringify(o, null, 2) + '\n';
}

/** Checks everything; returns { ok, errors: {field: text}, warnings: {field: text}, meta (normalised) }. */
export function checkMeta(meta) {
  const errors = {}, warnings = {};
  const out = { ...meta };
  out.name = String(meta.name || '').trim();
  if (!out.name) errors.name = 'Give the livery a name';
  else if (out.name.length > 64) warnings.name = 'Long names may be cut off in the Liveries list';
  const r = normaliseRegistration(meta.registration);
  out.registration = r.value;
  if (!r.ok) errors.registration = r.error;
  else if (r.warn) warnings.registration = r.warn;
  const s = normaliseSelcal(meta.selcal);
  out.selcal = s.value;
  if (!s.ok) errors.selcal = s.error;
  else if (s.reordered) warnings.selcal = `Written as ${s.value}: each pair goes in alphabetical order`;
  return { ok: Object.keys(errors).length === 0, errors, warnings, meta: out };
}

/** Folder and file names that work on Windows. */
export function safeFileName(name) {
  const s = String(name || 'livery').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  const r = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) ? s + '_' : s;
  return r.slice(0, 80) || 'livery';
}
