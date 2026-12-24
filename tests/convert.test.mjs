// Conversion tests on NVAN's own example livery. They need the derived kit assets (app/kit,
// built by tools/build_kit_assets.py) and a checkout of the paint kit (KIT_DIR); they skip otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { nodeKit, loadPNG, exampleFile, withGuides, diffStats, haveAssets, haveKit, KIT_DIR } from './helpers.mjs';
import { prepare, convertPrepared } from '../app/js/pipeline.js';
import { DEFAULT_OPTIONS, resample } from '../app/js/convert.js';
import { encodePNG, decodePNG } from '../app/js/png.js';
import { readPSD, flattenPSD } from '../app/js/psd.js';

const skip = !(haveAssets && haveKit) && 'needs app/kit and the paint kit checkout';
const kit = haveAssets ? nodeKit() : null;
const SHEETS = ['a320_fuselage', 'a320_tail', 'a320_wings', 'a320_engines_cfm', 'a320_engines_iae', 'a320_engines_leap'];

async function run(name, img) {
  const png = await encodePNG({ ...img, channels: 4 });
  const prep = await prepare(name, png, kit);
  const res = await convertPrepared(prep, kit, DEFAULT_OPTIONS);
  kit.release();
  return { prep, res };
}
const codes = (res) => res.report.fixes.map((f) => f.code);

for (const sheet of SHEETS) {
  test(`${sheet}: a correct export passes through unchanged`, { skip }, async () => {
    const ex = await loadPNG(exampleFile(sheet));
    const { prep, res } = await run('whatever.png', ex);
    assert.equal(prep.sheetId, sheet);
    assert.equal(prep.identity.orientation, 'none');
    const d = diffStats(res.rgb, ex);
    // only the fuselage changes: its few red stencils on dark paint are turned light, as NVAN does
    assert.ok(d.mean < 0.05, JSON.stringify(d));
    assert.deepEqual(codes(res).filter((c) => c !== 'stencils'), []);
    assert.equal(res.report.warnings.length, 0, JSON.stringify(res.report.warnings));
  });
}

for (const sheet of ['a320_tail', 'a320_fuselage', 'a320_wings', 'a320_engines_iae']) {
  test(`${sheet}: guides left visible are taken out`, { skip }, async () => {
    const ex = await loadPNG(exampleFile(sheet));
    const g = await withGuides(ex, sheet, kit);
    const before = diffStats(new Uint8Array(g.data.filter((_, i) => i % 4 !== 3)), ex);
    const { prep, res } = await run(`${sheet} FINAL.png`, g);
    assert.equal(prep.sheetId, sheet);
    assert.ok(codes(res).includes('guides'));
    const after = diffStats(res.rgb, ex);
    assert.ok(after.mean < 1.5 && after.mean < before.mean / 8, `before ${before.mean} after ${after.mean}`);
  });
}

test('a flipped, badly named sheet is recognised and turned back', { skip }, async () => {
  const ex = await loadPNG(exampleFile('a320_wings'));
  const w = ex.width, row = w * 4, flipped = new Uint8Array(ex.data.length);
  for (let y = 0; y < w; y++) flipped.set(ex.data.subarray((w - 1 - y) * row, (w - y) * row), y * row);
  const { prep, res } = await run('IMG_2231.png', { ...ex, data: flipped });
  assert.equal(prep.sheetId, 'a320_wings');
  assert.equal(prep.identity.orientation, 'flipY');
  assert.ok(diffStats(res.rgb, ex).mean < 0.05);
});

test('a half-size export is enlarged with crisp details', { skip }, async () => {
  const ex = await loadPNG(exampleFile('a320_tail'));
  const { prep, res } = await run('a320_tail.png', resample(ex, 2048));
  assert.equal(prep.sheetId, 'a320_tail');
  assert.ok(codes(res).includes('details'));
  assert.ok(diffStats(res.rgb, ex).mean < 1, JSON.stringify(diffStats(res.rgb, ex)));
});

test('paint on a transparent layer gets the white aircraft and details under it', { skip }, async () => {
  const ex = await loadPNG(exampleFile('a320_tail'));
  const blank = await decodePNG(new Uint8Array(readFileSync(path.join(KIT_DIR, 'blank', 'a320_tail.png'))));
  const t = new Uint8Array(ex.data);
  let cleared = 0;
  for (let i = 0; i < ex.width * ex.height; i++) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(ex.data[i * 4 + c] - blank.data[i * 3 + c]));
    if (d <= 2) { t[i * 4 + 3] = 0; cleared++; }
  }
  assert.ok(cleared > ex.width * ex.height * 0.5);
  const { res } = await run('tail.png', { ...ex, data: t });
  assert.ok(codes(res).includes('transparent'));
  assert.ok(diffStats(res.rgb, ex).mean < 0.2, JSON.stringify(diffStats(res.rgb, ex)));
});

test('the kit template PSD, flattened with guides hidden, is the blank sheet', { skip }, async () => {
  const psd = await readPSD(new Uint8Array(readFileSync(path.join(KIT_DIR, 'templates', 'a320_tail.psd'))));
  const f = flattenPSD(psd);
  const blank = await decodePNG(new Uint8Array(readFileSync(path.join(KIT_DIR, 'blank', 'a320_tail.png'))));
  let max = 0;
  for (let i = 0; i < 4096 * 4096; i++) for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(f.image.data[i * 4 + c] - blank.data[i * 3 + c]));
  assert.ok(max <= 1, 'max difference ' + max);
});
