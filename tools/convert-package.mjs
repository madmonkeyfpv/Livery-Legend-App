#!/usr/bin/env node
// Converts a Fenix A320 or MSFS A320neo livery package (zip or folder) into NVAN sheets, without the browser.
//   node tools/convert-package.mjs <package.zip | folder> <output folder> [--only <texture folder name part>]
// Writes one folder per livery found: a320_*.png and nvan-livery.json.
import { readFileSync, writeFileSync, mkdirSync, statSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKit, SIZE } from '../app/js/kit.js';
import { processSheet, DEFAULT_OPTIONS } from '../app/js/convert.js';
import { encodePNG } from '../app/js/png.js';
import { readZip } from '../app/js/zip.js';
import { fromCfg, buildJSON, checkMeta, safeFileName, randomSelcal } from '../app/js/meta.js';
import { textureKey, detectLayout, selcalFromCfg, decodeSource, planSheets } from '../app/js/simimport.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [input, outDir, ...rest] = process.argv.slice(2);
if (!input || !outDir) {
  console.error('usage: node tools/convert-package.mjs <package.zip | folder> <output folder> [--only <name part>]');
  process.exit(2);
}
const only = rest[0] === '--only' ? rest[1] : null;

async function entries(p) {
  if (statSync(p).isDirectory()) {
    const out = [];
    const walk = (d) => {
      for (const n of readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, n.name);
        if (n.isDirectory()) walk(f);
        else out.push({ path: path.relative(p, f).split(path.sep).join('/'), read: async () => new Uint8Array(readFileSync(f)) });
      }
    };
    walk(p);
    return out;
  }
  const list = await readZip(new Blob([readFileSync(p)]));
  return list.map((e) => ({ path: e.name, read: e.read }));
}

const kit = createKit(async (name) => new Uint8Array(readFileSync(path.join(ROOT, 'app', 'kit', name))));
const loadMap = async (layout, file) => new Uint8Array(readFileSync(path.join(ROOT, 'app', 'remap', layout, file)));
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

const all = await entries(input);
const dirs = new Map();
for (const e of all) {
  if (!/\.(dds|png)$/i.test(e.path)) continue;
  const d = dirOf(e.path);
  if (!dirs.has(d)) dirs.set(d, []);
  dirs.get(d).push(e);
}
let done = 0;
for (const [dir, files] of dirs) {
  const layout = detectLayout(files.map((f) => textureKey(f.path)));
  if (!layout || (only && !dir.includes(only))) continue;
  const cfg = all.filter((e) => /aircraft\.cfg$/i.test(e.path) && dir.startsWith(dirOf(e.path))).sort((a, b) => b.path.length - a.path.length)[0];
  const meta = { name: '', registration: '', selcal: '', registrationPaint: layout.registrationPaint || '' };
  if (cfg) {
    const text = new TextDecoder().decode(await cfg.read());
    Object.assign(meta, fromCfg(text));
    const sc = selcalFromCfg(text);
    if (sc) meta.selcal = sc;
    if (meta.registration && !/[A-Z0-9]{2,}/i.test(meta.registration)) meta.registration = '';
  }
  if (!meta.selcal) meta.selcal = randomSelcal();
  console.log(`\n${dir}: ${layout.label} — ${meta.name || '(no name)'} ${meta.registration || ''}`);
  for (const n of layout.notes) console.log('  note: ' + n);
  const byKey = new Map(files.map((f) => [textureKey(f.path), f]));
  const cache = new Map();
  const getSource = (key) => {
    if (!cache.has(key)) {
      const e = byKey.get(key);
      cache.set(key, e ? e.read().then((b) => decodeSource(b, () => { throw new Error('Unsupported texture ' + key); })) : Promise.resolve(null));
    }
    return cache.get(key);
  };
  const target = path.join(outDir, safeFileName(meta.name || path.basename(dir)));
  mkdirSync(target, { recursive: true });
  const plans = planSheets(layout, getSource, loadMap);
  for (let i = 0; i < plans.length; i++) {
    const plan = plans[i];
    const t0 = Date.now();
    const built = await plan.build(kit);
    const res = await processSheet(built.image, plan.sheetId, kit, { ...DEFAULT_OPTIONS });
    kit.release();
    const png = await encodePNG({ width: SIZE, height: SIZE, channels: 3, data: res.rgb });
    writeFileSync(path.join(target, plan.sheetId + '.png'), png);
    console.log(`  ${plan.sheetId}.png  ${(png.length / 1e6).toFixed(1)} MB  ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    for (const n of built.notes) console.log('    ' + n);
    for (const f of res.report.fixes) console.log('    fix: ' + f.text);
    for (const w of res.report.warnings) console.log('    warning: ' + w.text);
    const later = new Set(plans.slice(i + 1).flatMap((p) => p.keys));
    for (const k of [...cache.keys()]) if (!later.has(k)) cache.delete(k);
  }
  const chk = checkMeta(meta);
  if (chk.ok) writeFileSync(path.join(target, 'nvan-livery.json'), buildJSON({ ...chk.meta, registrationPaint: meta.registrationPaint }));
  else console.log('  nvan-livery.json not written: ' + Object.values(chk.errors).join('; '));
  console.log('  -> ' + target);
  done++;
}
if (!done) { console.error('No Fenix A320 or MSFS A320neo livery found in ' + input); process.exit(1); }
