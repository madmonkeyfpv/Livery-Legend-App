import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { textureKey, detectLayout, selcalFromCfg, sampleColour, parseMap, inflate, applyMap, tintSheet, fixSeams, FUSELAGE_SEAMS, LAYOUTS } from '../app/js/simimport.js';
import { decodeDDS } from '../app/js/dds.js';
import { SIZE } from '../app/js/kit.js';
import { ROOT } from './helpers.mjs';

test('texture names from MSFS package files', () => {
  assert.equal(textureKey('a/TEXTURE.X/A320_FUSE_1_ALBD.PNG.dds'), 'A320_FUSE_1_ALBD');
  assert.equal(textureKey('A320NEO_AIRFRAME_FUSELAGE_COMP.PNG.DDS'), 'A320NEO_AIRFRAME_FUSELAGE_COMP');
  assert.equal(textureKey('x/a32x_wing_albd.png'), 'A32X_WING_ALBD');
});

test('package layouts are recognised from their texture names', () => {
  assert.equal(detectLayout(['A320_FUSE_1_ALBD', 'A320_FUSE_2_ALBD', 'A320_TAIL_ALBD'])?.id, 'fenix-a320');
  assert.equal(detectLayout(['A320NEO_AIRFRAME_FUSELAGE_ALBD', 'A320NEO_AIRFRAME_WINGS_ALBD'])?.id, 'asobo-a320neo');
  assert.equal(detectLayout(['a320_fuselage', 'a320_tail']), null);
});

test('every lookup map a layout names is shipped', () => {
  for (const l of LAYOUTS) for (const s of l.sheets) if (s.map) {
    assert.ok(existsSync(path.join(ROOT, 'app', 'remap', l.id, s.map)), `${l.id}/${s.map}`);
  }
});

test('SELCAL from aircraft.cfg', () => {
  assert.equal(selcalFromCfg('[FLTSIM.0]\natc_id = "G-BUSI"\nfnx_selcal_code = EQ-FG\n'), 'EQ-FG');
  assert.equal(selcalFromCfg('selcal = "abcd"'), 'ABCD');
  assert.equal(selcalFromCfg('atc_id = "_"'), '');
});

test('DDS decoding can reduce while decoding', () => {
  // 8×8 BC1 picture: four blocks, each a flat colour
  const head = new Uint8Array(128);
  const dv = new DataView(head.buffer);
  head.set([0x44, 0x44, 0x53, 0x20]);
  dv.setUint32(4, 124, true); dv.setUint32(12, 8, true); dv.setUint32(16, 8, true);
  dv.setUint32(76, 32, true); dv.setUint32(80, 4, true); head.set([0x44, 0x58, 0x54, 0x31], 84);
  const block = (c565) => [c565 & 255, c565 >> 8, c565 & 255, c565 >> 8, 0, 0, 0, 0];
  const body = new Uint8Array([...block(0xf800), ...block(0x07e0), ...block(0x001f), ...block(0xffff)]);
  const b = new Uint8Array(128 + body.length); b.set(head); b.set(body, 128);
  const full = decodeDDS(b);
  const half = decodeDDS(b, { maxSize: 4 });
  assert.equal(half.width, 4);
  for (const [x, y] of [[0, 0], [3, 0], [0, 3], [3, 3]]) {
    const i = (y * 4 + x) * 4, j = (y * 2 * 8 + x * 2) * 4;
    assert.deepEqual([...half.data.subarray(i, i + 3)], [...full.data.subarray(j, j + 3)]);
  }
});

test('colour sampling: median of rects, or the most common colour', () => {
  const w = 64, data = new Uint8Array(w * w * 4).fill(255);
  for (let i = 0; i < w * w; i++) if (i % w < 40) { data[i * 4] = 20; data[i * 4 + 1] = 30; data[i * 4 + 2] = 50; }
  const img = { width: w, height: w, data };
  assert.deepEqual(sampleColour(img, null), [20, 30, 50]);
  assert.deepEqual(sampleColour(img, [[0.8, 0.1, 0.1, 0.1]]), [255, 255, 255]);
});

test('lookup maps read the right source texel, and leave the rest white', async () => {
  const res = 8, raw = new Uint16Array(res * res * 3);
  // left half reads source 1 at its own position, right half has no source
  for (let y = 0; y < res; y++) for (let x = 0; x < res / 2; x++) {
    const i = (y * res + x) * 3;
    raw[i] = 1; raw[i + 1] = Math.round(((x + 0.5) / res) * 65535); raw[i + 2] = Math.round(((y + 0.5) / res) * 65535);
  }
  const map = parseMap(await inflate(gzipSync(Buffer.from(raw.buffer))));
  assert.equal(map.res, 8);
  const S = 16, src = { width: S, height: S, data: new Uint8Array(S * S * 4) };
  for (let i = 0; i < S * S; i++) { src.data[i * 4] = 200; src.data[i * 4 + 1] = 10; src.data[i * 4 + 2] = 10; src.data[i * 4 + 3] = 255; }
  const white = { data: new Uint8Array(SIZE * SIZE * 3).fill(246) };
  const zones = { data: new Uint8Array(SIZE * SIZE).fill(0) };
  const out = applyMap(map, [src], white, zones, null);
  const px = (x, y) => [...out.data.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3)];
  assert.deepEqual(px(100, 2000), [200, 10, 10]);
  assert.deepEqual(px(4000, 2000), [246, 246, 246]);
  zones.data.fill(1);
  const tinted = tintSheet(white, zones, [19, 26, 41]);
  assert.deepEqual([...tinted.data.subarray(0, 3)], [19, 26, 41]);
});

test('rows beside a fuselage strip seam take the paint of their own strip', () => {
  const data = new Uint8Array(SIZE * SIZE * 4), sourced = new Uint8Array(SIZE * SIZE);
  // as a 1024² map fills them: each 4k row takes the strip under its nearest map texel's centre
  const keelRow = (r, b) => (Math.round((r + 0.5) / 4 - 0.5) + 0.5) * 4 < b;
  for (let r = 0; r < SIZE; r++) {
    const b = FUSELAGE_SEAMS.find((x) => Math.abs(r - x) < 20);
    const keel = b !== undefined && keelRow(r, b);
    data.fill(keel ? 200 : 250, r * SIZE * 4, (r + 1) * SIZE * 4);
    sourced.fill(keel ? 1 : 0, r * SIZE, (r + 1) * SIZE);
  }
  assert.equal(data[1843 * SIZE * 4], 200);                      // the crown's first row read from the keel
  assert.equal(data[920 * SIZE * 4], 250);                       // a keel row read from the crown
  fixSeams({ data, sourced }, FUSELAGE_SEAMS, 1024);
  const at = (r) => data[(r * SIZE + 500) * 4];
  assert.deepEqual([919, 920, 921, 922].map(at), [200, 200, 225, 250]);   // 921 is cut by the line at 921.5
  assert.deepEqual([1842, 1843, 1844].map(at), [200, 250, 250]);
  assert.deepEqual([2763, 2764].map(at), [200, 250]);
  assert.equal(sourced[1843 * SIZE + 500], 0);
  assert.equal(sourced[920 * SIZE + 500], 1);
  assert.deepEqual(LAYOUTS.find((l) => l.id === 'fenix-a320').sheets[0].seams, FUSELAGE_SEAMS);
});

const FENIX_ZIP = process.env.FENIX_ZIP;
test('a Fenix package converts end to end', { skip: !FENIX_ZIP && 'set FENIX_ZIP to a Fenix A320 livery zip' }, async () => {
  const { execFileSync } = await import('node:child_process');
  const out = path.join(ROOT, '.work', 'test-fenix');
  const log = execFileSync(process.execPath, ['--max-old-space-size=6000', path.join(ROOT, 'tools', 'convert-package.mjs'), FENIX_ZIP, out], { encoding: 'utf8' });
  assert.match(log, /Fenix A320/);
  assert.match(log, /a320_fuselage\.png/);
  assert.ok(readFileSync);
});
