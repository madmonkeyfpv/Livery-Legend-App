import { describe, expect, it } from 'vitest';
import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import {
  buildLiveryPackage,
  ddsSidecarJson,
  liveryFallbacks,
  packageNames,
  slug,
  toFileTime,
  type PackageInput,
} from '../src/export/package';
import { zipPackage } from '../src/export/zip';
import { parseCfg, readFallbacks } from '../src/parse/cfg';

const date = new Date(Date.UTC(2024, 0, 2, 3, 4, 5));
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

function input(over: Partial<PackageInput> = {}): PackageInput {
  return {
    creator: 'Ada Painter',
    liveryName: 'Blue Sky',
    baseFolder: 'TestJet',
    baseTextureDir: 'SimObjects/Airplanes/TestJet/texture',
    baseFallbacks: ['..\\..\\..\\..\\texture\\DetailMap', '..\\..\\TestJet_Common\\texture'],
    baseTitle: 'Test Jet',
    uiManufacturer: 'TestCo',
    uiType: 'TJ-1',
    registration: 'XX-LVY',
    extraFltsim: [['atc_id_enable', '0']],
    basePackageName: 'testco-aircraft-testjet',
    baseManifest: { title: 'Test Jet', package_version: '1.2.3', minimum_game_version: '1.30.0' },
    textures: [{ name: 'TestJet_FUSELAGE_ALBD.PNG.DDS', dds: new Uint8Array(200) }],
    thumbnail: new Uint8Array(10),
    thumbnailSmall: new Uint8Array(5),
    date,
    demo: true,
    ...over,
  };
}

describe('names', () => {
  it('slugs and names the package', () => {
    expect(slug('Ada Painter!')).toBe('ada-painter');
    expect(slug('  ')).toBe('livery');
    expect(packageNames('Ada Painter', 'TestJet', 'Blue Sky')).toEqual({
      packageFolder: 'ada-painter-livery-testjet-blue-sky',
      liveryId: 'blue_sky',
      aircraftFolder: 'TestJet_blue_sky',
      textureFolder: 'texture.blue_sky',
    });
  });
});

describe('FILETIME', () => {
  it('converts dates exactly (beyond 2^53)', () => {
    expect(toFileTime(new Date(0))).toBe(116444736000000000n);
    expect(toFileTime(date)).toBe(BigInt(date.getTime()) * 10000n + 116444736000000000n);
    expect(ddsSidecarJson(date)).toBe(`{"Version":2,"SourceFileDate":${toFileTime(date)},"Flags":["FL_BITMAP_COMPRESSION"]}`);
  });
});

describe('texture.cfg fallbacks', () => {
  it('points at the base texture folder first, then re-bases the base chain', () => {
    const fb = liveryFallbacks('SimObjects/Airplanes/TestJet/texture', ['..\\..\\..\\..\\texture\\DetailMap', '..\\..\\TestJet_Common\\texture'], 'SimObjects/Airplanes/TestJet_blue/texture.blue');
    expect(fb).toEqual(['..\\..\\TestJet\\texture', '..\\..\\..\\..\\texture\\DetailMap', '..\\..\\TestJet_Common\\texture']);
  });
});

describe('livery package', () => {
  const pkg = buildLiveryPackage(input());
  const f = pkg.files;
  const tex = 'SimObjects/Airplanes/TestJet_blue_sky/texture.blue_sky';

  it('contains a new package only, with the expected layout', () => {
    expect([...f.keys()].sort()).toEqual(
      [
        'SimObjects/Airplanes/TestJet_blue_sky/aircraft.cfg',
        `${tex}/texture.cfg`,
        `${tex}/TestJet_FUSELAGE_ALBD.PNG.DDS`,
        `${tex}/TestJet_FUSELAGE_ALBD.PNG.DDS.json`,
        `${tex}/TestJet_FUSELAGE_ALBD.PNG.DDS.FLAGS`,
        `${tex}/thumbnail.JPG`,
        `${tex}/thumbnail_small.JPG`,
        'layout.json',
        'manifest.json',
      ].sort(),
    );
    expect(dec(f.get(`${tex}/TestJet_FUSELAGE_ALBD.PNG.DDS.FLAGS`)!)).toBe('_DEFAULT=+NOMIPMAP');
  });

  it('writes aircraft.cfg as a variation that inherits model, panel and sound', () => {
    const text = dec(f.get('SimObjects/Airplanes/TestJet_blue_sky/aircraft.cfg')!);
    const cfg = parseCfg(text);
    expect(cfg.get('VERSION', 'major')).toBe('1');
    expect(cfg.get('VARIATION', 'base_container')).toBe('..\\TestJet');
    expect(cfg.get('FLTSIM.0', 'title')).toBe('Test Jet Blue Sky');
    expect(cfg.get('FLTSIM.0', 'texture')).toBe('blue_sky');
    expect(cfg.get('FLTSIM.0', 'model')).toBe('');
    expect(cfg.get('FLTSIM.0', 'atc_id_enable')).toBe('0');
    expect(text).toContain('atc_id_enable = 0\r\n');
    expect(cfg.get('FLTSIM.0', 'panel')).toBeUndefined();
    expect(cfg.get('FLTSIM.0', 'sound')).toBeUndefined();
    expect(text).toContain('\r\n');
  });

  it('writes texture.cfg fallbacks', () => {
    expect(readFallbacks(parseCfg(dec(f.get(`${tex}/texture.cfg`)!)))[0]).toBe('..\\..\\TestJet\\texture');
  });

  it('writes a manifest with a dependency on the base package and the demo marker', () => {
    const m = JSON.parse(dec(f.get('manifest.json')!));
    expect(m.content_type).toBe('LIVERY');
    expect(m.dependencies).toEqual([{ name: 'testco-aircraft-testjet', package_version: '1.2.3' }]);
    expect(m.minimum_game_version).toBe('1.30.0');
    expect(m.liverycreator_build).toEqual({ demo: true });
    const noName = JSON.parse(dec(buildLiveryPackage(input({ basePackageName: undefined })).files.get('manifest.json')!));
    expect(noName.dependencies[0].name).toBe('Test Jet');
  });

  it('lists every file except itself and manifest.json in layout.json with exact sizes and FILETIME', () => {
    const text = dec(f.get('layout.json')!);
    expect(text).toContain(`"date": ${toFileTime(date)}`);
    const layout = JSON.parse(text);
    const paths = layout.content.map((c: { path: string }) => c.path);
    expect(paths).not.toContain('layout.json');
    expect(paths).not.toContain('manifest.json');
    expect(paths.length).toBe(f.size - 2);
    for (const c of layout.content) expect(c.size).toBe(f.get(c.path)!.length);
  });

  it('zips under the package folder', async () => {
    const blob = await zipPackage(pkg.names.packageFolder, f);
    const entries = await new ZipReader(new BlobReader(blob)).getEntries();
    expect(entries.every((e) => e.filename.startsWith('ada-painter-livery-testjet-blue-sky/'))).toBe(true);
    // Plain deflate, never flagged as encrypted (Explorer must be able to extract it).
    expect(entries.every((e) => !e.encrypted)).toBe(true);
    const man = entries.find((e) => e.filename.endsWith('/manifest.json'))!;
    expect(JSON.parse(await man.getData!(new TextWriter())).title).toBe('Test Jet Blue Sky');
  });
});
