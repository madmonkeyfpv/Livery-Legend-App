import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePNG, decodePNG, toRGBA, pngInfo } from '../app/js/png.js';
import { writeZip, readZip } from '../app/js/zip.js';
import { crc32 } from '../app/js/crc32.js';
import { normaliseSelcal, randomSelcal, normaliseRegistration, parseLenientJSON, fromJSON, fromCfg, buildJSON, checkMeta, safeFileName, SELCAL_LETTERS } from '../app/js/meta.js';
import { guessFromName, reorient, ORIENTATIONS, resample } from '../app/js/convert.js';
import { decodeTGA } from '../app/js/decode.js';

const te = new TextEncoder();

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(te.encode('123456789')), 0xcbf43926);
});

test('PNG round trip, RGB and RGBA, and the header NVAN needs', async () => {
  for (const channels of [3, 4]) {
    const w = 37, h = 23, data = new Uint8Array(w * h * channels);
    for (let i = 0; i < data.length; i++) data[i] = (i * 7919) & 255;
    const png = await encodePNG({ width: w, height: h, channels, data });
    const info = pngInfo(png);
    assert.equal(info.width, w);
    assert.equal(info.height, h);
    assert.equal(png[24], 8, 'bit depth');
    assert.equal(png[25], channels === 3 ? 2 : 6, 'colour type');
    const back = await decodePNG(png);
    assert.equal(back.channels, channels);
    assert.deepEqual(Buffer.from(back.data), Buffer.from(data));
  }
});

test('toRGBA expands RGB', async () => {
  const png = await encodePNG({ width: 2, height: 1, channels: 3, data: new Uint8Array([1, 2, 3, 4, 5, 6]) });
  const img = toRGBA(await decodePNG(png));
  assert.deepEqual([...img.data], [1, 2, 3, 255, 4, 5, 6, 255]);
});

test('ZIP round trip with stored and deflated entries and UTF-8 names', async () => {
  const a = new Uint8Array(5000).map((_, i) => i & 255);
  const b = te.encode('{\n  "name": "Ça va Airlines"\n}\n'.repeat(20));
  const blob = await writeZip([{ name: 'a320_tail.png', data: a }, { name: 'dossier/nvan-livery.json', data: b, compress: true }]);
  const entries = await readZip(blob);
  assert.deepEqual(entries.map((e) => e.name), ['a320_tail.png', 'dossier/nvan-livery.json']);
  assert.deepEqual(Buffer.from(await entries[0].read()), Buffer.from(a));
  assert.deepEqual(Buffer.from(await entries[1].read()), Buffer.from(b));
});

test('SELCAL rules', () => {
  assert.deepEqual(normaliseSelcal('bm-hq'), { value: 'BM-HQ', ok: true, reordered: false });
  assert.equal(normaliseSelcal('MBQH').value, 'BM-HQ');
  assert.equal(normaliseSelcal('MBQH').reordered, true);
  assert.equal(normaliseSelcal('AB-CI').ok, false);
  assert.equal(normaliseSelcal('AA-BC').ok, false);
  assert.equal(normaliseSelcal('ABC').ok, false);
  assert.equal(normaliseSelcal('').ok, true);
  for (let k = 0; k < 200; k++) {
    const s = randomSelcal();
    assert.match(s, /^[A-S]{2}-[A-S]{2}$/);
    assert.equal(normaliseSelcal(s).value, s);
    assert.ok([...s.replace('-', '')].every((c) => SELCAL_LETTERS.includes(c)));
  }
});

test('registrations', () => {
  assert.equal(normaliseRegistration(' ec-tst ').value, 'EC-TST');
  assert.equal(normaliseRegistration('N123AB').warn, null);
  assert.ok(normaliseRegistration('GABCD').warn);
  assert.equal(normaliseRegistration('EC_TST').ok, false);
  assert.equal(normaliseRegistration('').ok, false);
});

test('nvan-livery.json is written exactly like the kit example', () => {
  const json = buildJSON({ name: 'ACME Airlines', registration: 'EC-TST', selcal: 'BM-HQ', registrationPaint: 'painted' });
  assert.equal(json, '{\n  "name": "ACME Airlines",\n  "registration": "EC-TST",\n  "selcal": "BM-HQ",\n  "registrationPaint": "painted"\n}\n');
  assert.equal(te.encode(json).length, 113);
  assert.equal(buildJSON({ name: 'X', registration: 'G-ABCD', selcal: '' }), '{\n  "name": "X",\n  "registration": "G-ABCD"\n}\n');
});

test('reading metadata from hand-written JSON and aircraft.cfg', () => {
  const o = parseLenientJSON("\uFEFF{ // mine\n name: 'Blue Sky', 'Reg': 'G-BLUE', selcal: 'ab-cd', }");
  assert.deepEqual(fromJSON(o), { name: 'Blue Sky', registration: 'G-BLUE', selcal: 'ab-cd' });
  assert.deepEqual(fromCfg('[FLTSIM.0]\ntitle = "Airbus A320 Blue"\natc_id = "G-BLUE" ; tail\nui_variation="Blue Sky"\n'), { name: 'Blue Sky', registration: 'G-BLUE' });
  const c = checkMeta({ name: ' Blue ', registration: 'g-blue', selcal: 'dcba' });
  assert.equal(c.ok, true);
  assert.equal(c.meta.selcal, 'CD-AB');
  assert.equal(checkMeta({ name: '', registration: 'x' }).ok, false);
});

test('Windows-safe file names', () => {
  assert.equal(safeFileName('ACME: "New" livery?.'), 'ACME New livery');
  assert.equal(safeFileName('CON'), 'CON_');
  assert.equal(safeFileName(''), 'livery');
});

test('sheet names guessed from file names', () => {
  const cases = {
    'a320_tail.png': 'a320_tail', 'My Fuselage v2.psd': 'a320_fuselage', 'wing_left.png': 'a320_wings',
    'my wings FINAL v3.png': 'a320_wings', 'Vertical stabilizer.png': 'a320_tail', 'engines_leap.png': 'a320_engines_leap',
    'IAE nacelle.png': 'a320_engines_iae', 'cfm56.png': 'a320_engines_cfm', 'IMG_2231.png': null, 'myFinFinal.png': 'a320_tail', 'finalWingsPSD.psd': 'a320_wings',
  };
  for (const [name, id] of Object.entries(cases)) assert.equal(guessFromName(name)?.id ?? null, id, name);
});

test('every orientation is undone by reorient', () => {
  const w = 4, h = 4, base = new Uint8Array(w * h * 4).map((_, i) => i);
  const img = { width: w, height: h, data: base };
  // build each transformed input by brute force, then check reorient brings it back
  const tf = {
    none: (x, y) => [x, y], flipY: (x, y) => [x, h - 1 - y], flipX: (x, y) => [w - 1 - x, y], rot180: (x, y) => [w - 1 - x, h - 1 - y],
    rot90: (x, y) => [w - 1 - y, x], rot270: (x, y) => [y, h - 1 - x], transpose: (x, y) => [y, x], transverse: (x, y) => [w - 1 - y, h - 1 - x],
  };
  for (const { id } of ORIENTATIONS) {
    const src = new Uint8Array(base.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [sx, sy] = tf[id](x, y);
      src.set(base.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (sy * w + sx) * 4);
    }
    assert.deepEqual([...reorient({ width: w, height: h, data: src }, id).data], [...img.data], id);
  }
});

test('resample keeps flat colour and size', () => {
  const img = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(200) };
  const up = resample(img, 16), down = resample(img, 4), odd = resample({ width: 6, height: 6, data: new Uint8Array(6 * 6 * 4).fill(90) }, 16);
  assert.equal(up.width, 16); assert.equal(down.width, 4); assert.equal(odd.width, 16);
  assert.ok(up.data.every((v) => v === 200));
  assert.ok(down.data.every((v) => v === 200));
  assert.ok(odd.data.every((v) => v === 90));
});

test('TGA: uncompressed and RLE, bottom-up', () => {
  // 2x2 BGR, bottom-left origin
  const hdr = (type) => { const h = new Uint8Array(18); h[2] = type; h[12] = 2; h[14] = 2; h[16] = 24; return h; };
  const raw = new Uint8Array([...hdr(2), 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255]);
  const img = decodeTGA(raw);
  // bottom row in file first: red, green; top row: blue, white
  assert.deepEqual([...img.data], [0, 0, 255, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 255, 0, 255]);
  const rle = new Uint8Array([...hdr(10), 0x81, 0, 0, 255, 0x81, 255, 0, 0]);
  assert.deepEqual([...decodeTGA(rle).data], [0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
});
