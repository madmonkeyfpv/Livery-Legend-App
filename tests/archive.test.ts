import { describe, expect, it } from 'vitest';
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js';
import { Archive, MemorySource, ZipSource } from '../src/zip/archive';
import { listAircraft, resolveAircraft, findTexture } from '../src/msfs/discover';
import { syntheticPackage } from './fixtures/synthetic';

async function zipOf(files: Record<string, Uint8Array>): Promise<Blob> {
  const w = new ZipWriter(new BlobWriter('application/zip'));
  for (const [k, v] of Object.entries(files)) await w.add(k, new Uint8ArrayReader(v));
  return w.close();
}

describe('archive', () => {
  it('reads a real zip lazily and finds the package root', async () => {
    const blob = await zipOf(syntheticPackage('Wrapper/test-aircraft-pkg/'));
    const archive = new Archive(await ZipSource.open(blob));
    expect(archive.root).toBe('Wrapper/test-aircraft-pkg/');
    expect(archive.packageFolder).toBe('test-aircraft-pkg');
    // Case-insensitive lookup returns original case.
    expect(archive.resolve('simobjects/airplanes/testjet/AIRCRAFT.CFG')).toBe('SimObjects/Airplanes/TestJet/aircraft.cfg');
    const text = await archive.readText('SIMOBJECTS/Airplanes/TestJet/model/model.cfg');
    expect(text).toContain('exterior=TestJet.xml');
  });

  it('handles packages zipped without a wrapping folder', () => {
    const archive = new Archive(new MemorySource(syntheticPackage('')));
    expect(archive.root).toBe('');
    expect(archive.packageFolder).toBeUndefined();
  });
});

describe('aircraft discovery', () => {
  const archive = new Archive(new MemorySource(syntheticPackage()));

  it('lists aircraft and skips livery variations', async () => {
    const list = await listAircraft(archive);
    expect(list.map((a) => a.name)).toEqual(['TestJet']);
    expect(list[0].title).toBe('Test Jet House');
    expect(list[0].manufacturer).toBe('TestCo');
    expect(list[0].type).toBe('TJ-1');
  });

  it('resolves model, merges, animations and texture chain', async () => {
    const [entry] = await listAircraft(archive);
    const r = await resolveAircraft(archive, entry);
    expect(r.mainGltf).toBe('SimObjects/Airplanes/TestJet/model/TestJet_LOD00.gltf');
    expect(r.mergeGltfs).toEqual(['SimObjects/Airplanes/TestJet_Parts/model/parts.gltf']);
    expect(r.animDefaults.get('gear_door_anim')).toBe(15);
    expect(r.textureChain[0]).toBe('SimObjects/Airplanes/TestJet/texture');
    expect(r.baseFallbacks).toEqual(['..\\..\\..\\..\\texture\\DetailMap', '..\\..\\..\\..\\texture']);
    expect(findTexture(archive, r.textureChain, 'C:/abs/testjet_fuselage_albd.png.dds')).toBe(
      'SimObjects/Airplanes/TestJet/texture/TestJet_FUSELAGE_ALBD.PNG.DDS',
    );
  });
});
