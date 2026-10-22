import { describe, expect, it } from 'vitest';
import { Archive, MemorySource } from '../src/zip/archive';
import { listAircraft, resolveAircraft } from '../src/msfs/discover';
import { assembleModel } from '../src/msfs/assemble';
import { buildFrame, toSide, worldY } from '../src/paint/frame';
import { CLS, buildSheets, classifyParts, paintableSheet, type Sheet } from '../src/paint/classify';
import { F_COVERED, F_FAR, rasterizeSheet } from '../src/paint/raster';
import { newPaintTarget, paintSurface } from '../src/paint/painter';
import { defaultDesign } from '../src/paint/design';
import { finPolygon, registrationSuffix, swooshPolygon, type ArtSet } from '../src/paint/art';
import type { ArtImage } from '../src/paint/canvas';
import { dilate, multiplyOnto } from '../src/paint/compose';
import { syntheticPackage } from './fixtures/synthetic';

async function load() {
  const archive = new Archive(new MemorySource(syntheticPackage()));
  const [entry] = await listAircraft(archive);
  const model = await assembleModel(archive, await resolveAircraft(archive, entry), undefined);
  const frame = buildFrame(model.parts);
  const classes = classifyParts(model.parts, frame);
  const sheets = buildSheets(model.parts, classes, frame);
  return { model, frame, classes, sheets };
}

function solidArt(rgb: [number, number, number], f: { length: number; H: number }): ArtImage {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i++) data.set([...rgb, 255], i * 4);
  return { w: 4, h: 4, data, ppm: 4 / (f.length * 1.2), u0: -0.1 * f.length, v0: -f.H, v1: 4 * f.H, flipV: true };
}

describe('side-view frame', () => {
  it('measures the fuselage and finds the fin', async () => {
    const { frame } = await load();
    expect(frame.length).toBeCloseTo(20.5, 0);
    expect(frame.H).toBeGreaterThan(1.8);
    expect(frame.H).toBeLessThan(2.1);
    expect(frame.hw0).toBeGreaterThan(0.9);
    expect(frame.fin).not.toBeNull();
    expect(frame.fin!.vTop - frame.H).toBeGreaterThan(2.5);
    // Keel -> 0, crown -> 1 mid-fuselage, and the mapping inverts.
    const mid = toSide(frame, 2.5, 5);
    expect(mid.Y).toBeCloseTo(1, 1);
    expect(toSide(frame, 0.5, 5).Y).toBeCloseTo(0, 1);
    expect(worldY(frame, mid.s, toSide(frame, 1.7, 5).Y)).toBeCloseTo(1.7, 3);
    expect(toSide(frame, 4, -9).Y).toBeGreaterThan(1.5);
  });
});

describe('classification', () => {
  it('classifies fuselage, fin, wing and wingtip parts', async () => {
    const { model, classes } = await load();
    const count = (name: string, cls: number) => {
      const i = model.parts.findIndex((p) => p.nodeName === name && classes[model.parts.indexOf(p)].includes(cls));
      return i >= 0;
    };
    const fus = model.parts.filter((p) => p.nodeName === 'Fuselage');
    const fusCls = fus.flatMap((p) => Array.from(classes[model.parts.indexOf(p)]));
    expect(fusCls.filter((c) => c === CLS.fuselage).length).toBeGreaterThan(900);
    expect(fusCls.filter((c) => c === CLS.fin).length).toBe(4);
    expect(fusCls.filter((c) => c === CLS.wing).length).toBeGreaterThanOrEqual(6);
    expect(count('fence_mesh', CLS.wingtip)).toBe(true);
  });

  it('groups albedo sheets and finds each sheet’s dominant class', async () => {
    const { sheets } = await load();
    expect(sheets.map((s) => s.name)).toEqual(['TestJet_FUSELAGE_ALBD.PNG.DDS', 'TestJet_WING_ALBD.PNG.DDS']);
    expect(sheets[0].dominant).toBe('fuselage');
    expect(sheets[1].dominant).toBe('wing');
    expect(sheets.every(paintableSheet)).toBe(true);
    // Wing triangles reach far beyond 0.9 fuselage heights.
    expect(sheets[1].far.some((f) => f === 1)).toBe(true);
  });
});

describe('UV rasterisation and painting', () => {
  it('maps fuselage texels to side-view positions', async () => {
    const { sheets, frame } = await load();
    const S = rasterizeSheet(sheets[0], frame, 64, 64);
    let fus = 0, fin = 0;
    for (let i = 0; i < S.flags.length; i++) {
      if (!(S.flags[i] & F_COVERED)) continue;
      if (S.cls[i] === CLS.fuselage) {
        fus++;
        expect(S.Y[i]).toBeGreaterThan(-0.1);
        expect(S.Y[i]).toBeLessThan(1.1);
        expect(S.s[i]).toBeGreaterThan(-0.5);
        expect(S.s[i]).toBeLessThan(21);
      } else if (S.cls[i] === CLS.fin) {
        fin++;
        expect(S.Y[i]).toBeGreaterThan(1);
      }
    }
    expect(fus).toBeGreaterThan(64 * 40);
    expect(fin).toBeGreaterThan(10);
  });

  it('paints sides from their own art and multiplies once over the base', async () => {
    const { sheets, frame } = await load();
    const design = defaultDesign();
    const art: ArtSet = { left: solidArt([255, 0, 0], frame), right: solidArt([0, 0, 255], frame), top: null, doors: {} };
    const S = rasterizeSheet(sheets[0], frame, 64, 64);
    const t = newPaintTarget(64, 64);
    paintSurface(S, sheets[0], frame, design, art, t);
    let left = 0, right = 0;
    for (let i = 0; i < S.flags.length; i++) {
      if (S.cls[i] !== CLS.fuselage || !(S.flags[i] & F_COVERED)) continue;
      const px = Array.from(t.layer.subarray(i * 4, i * 4 + 3));
      if (S.x[i] > 0.2) {
        expect(px).toEqual([255, 0, 0]);
        left++;
      } else if (S.x[i] < -0.2) {
        expect(px).toEqual([0, 0, 255]);
        right++;
      }
    }
    expect(left).toBeGreaterThan(100);
    expect(right).toBeGreaterThan(100);
    // Multiply: grey base x red layer -> dark red, never compounding.
    const base = new Uint8ClampedArray(t.layer.length).fill(128);
    const out = multiplyOnto(base, t.layer, false);
    const i = S.x.findIndex((x, k) => x > 0.2 && S.cls[k] === CLS.fuselage);
    expect(Array.from(out.subarray(i * 4, i * 4 + 3))).toEqual([128, 0, 0]);
  });

  it('leaves texels shared with far-out parts unpainted on fuselage sheets', async () => {
    const { sheets, frame } = await load();
    const fus = sheets[0];
    // Add a far-out triangle (e.g. a flap-track fairing) reusing a fuselage UV region.
    const extra: Sheet = {
      ...fus,
      tris: fus.tris + 1,
      uv: Float32Array.from([...fus.uv, 0.3, 0.3, 0.5, 0.3, 0.4, 0.5]),
      pos: Float32Array.from([...fus.pos, 6, 1, 0, 6, 1, -1, 6.5, 1, -0.5]),
      nrm: Float32Array.from([...fus.nrm, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
      cls: Uint8Array.from([...fus.cls, CLS.wing]),
      far: Uint8Array.from([...fus.far, 1]),
    };
    const S = rasterizeSheet(extra, frame, 64, 64);
    const t = newPaintTarget(64, 64);
    const art: ArtSet = { left: solidArt([255, 0, 0], frame), right: solidArt([0, 0, 255], frame), top: null, doors: {} };
    paintSurface(S, extra, frame, defaultDesign(), art, t);
    const i = 26 * 64 + 25; // inside the far triangle
    expect(S.flags[i] & F_FAR).toBeTruthy();
    expect(Array.from(t.layer.subarray(i * 4, i * 4 + 3))).toEqual([255, 255, 255]);
  });

  it('dilates paint into UV gutters only', () => {
    const layer = new Uint8ClampedArray(3 * 1 * 4).fill(255);
    layer.set([10, 20, 30], 0);
    const mask = Uint8Array.from([1, 0, 0]);
    dilate(layer, mask, 3, 1, 1);
    expect(Array.from(layer.subarray(4, 7))).toEqual([10, 20, 30]);
    expect(Array.from(layer.subarray(8, 11))).toEqual([255, 255, 255]);
  });
});

describe('design geometry', () => {
  it('swoosh rises onto the fin and exits behind the trailing edge near the top', async () => {
    const { frame } = await load();
    const d = defaultDesign();
    d.swoosh.continueFin = true;
    const poly = swooshPolygon(frame, d.swoosh);
    const maxV = Math.max(...poly.map((p) => p[1]));
    const maxS = Math.max(...poly.map((p) => p[0]));
    expect(maxV).toBeGreaterThan(frame.H + 0.6 * (frame.fin!.vTop - frame.H));
    expect(maxS).toBeGreaterThan(frame.fin!.teTop);
    d.swoosh.style = 'none';
    expect(swooshPolygon(frame, d.swoosh)).toEqual([]);
  });
  it('builds fin designs and registration suffixes', async () => {
    const { frame } = await load();
    const d = defaultDesign();
    for (const design of ['split', 'stripe', 'diagonal', 'swoosh'] as const) {
      d.fin.design = design;
      expect(finPolygon(frame, d.fin).length).toBeGreaterThanOrEqual(4);
    }
    expect(registrationSuffix('XX-LVY')).toBe('VY');
    expect(registrationSuffix('N123AB')).toBe('AB');
  });
});
