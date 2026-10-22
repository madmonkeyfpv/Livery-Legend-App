import { describe, expect, it } from 'vitest';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { floatToHalf, halfToFloat, readAccessor } from '../src/gltf/accessors';
import { buildNodes, computeWorld, extractPrimitive, hiddenNodes, imageFileForTexture, isHiddenName, loadGltf, readMaterials } from '../src/gltf/doc';
import { sampleDefaultPose } from '../src/gltf/anim';
import { chooseVertexSpace, isNodeEquivalentSkin, skinVertices } from '../src/gltf/skin';
import { findAnchor, nameSimilarity } from '../src/gltf/anchors';
import { Archive, MemorySource } from '../src/zip/archive';
import { listAircraft, resolveAircraft } from '../src/msfs/discover';
import { assembleModel } from '../src/msfs/assemble';
import { syntheticPackage } from './fixtures/synthetic';

const archive = new Archive(new MemorySource(syntheticPackage()));
const MAIN = 'SimObjects/Airplanes/TestJet/model/TestJet_LOD00.gltf';

describe('half floats', () => {
  it('round-trips typical UV values', () => {
    for (const v of [0, 0.5, 1, 0.123, -2.5, 0.0001, 65504]) {
      expect(halfToFloat(floatToHalf(v))).toBeCloseTo(v, v > 1000 ? -1 : 3);
    }
  });
});

describe('Asobo optimized glTF', () => {
  it('decodes SHORT UVs as half floats and BYTE normals as /127', async () => {
    const doc = await loadGltf(archive, MAIN);
    expect(doc.optimized).toBe(true);
    const prim = doc.json.meshes[0].primitives[0];
    const p = extractPrimitive(doc, prim);
    for (let i = 0; i < p.uvs!.length; i++) {
      expect(p.uvs![i]).toBeGreaterThanOrEqual(0);
      expect(p.uvs![i]).toBeLessThanOrEqual(1);
    }
    for (let i = 0; i < p.normals!.length; i += 3) {
      const l = Math.hypot(p.normals![i], p.normals![i + 1], p.normals![i + 2]);
      expect(l).toBeGreaterThan(0.95);
      expect(l).toBeLessThan(1.05);
    }
    // Raw SHORT read without the half-float flag would give huge numbers.
    const raw = readAccessor(doc.json, doc.buffers, prim.attributes.TEXCOORD_0);
    expect(Math.max(...raw.data)).toBeGreaterThan(1000);
  });

  it('slices each primitive from the shared index/vertex buffers', async () => {
    const doc = await loadGltf(archive, MAIN);
    const prims = doc.json.meshes[0].primitives;
    const fus = extractPrimitive(doc, prims[0]);
    const fin = extractPrimitive(doc, prims[1]);
    const wing = extractPrimitive(doc, prims[2]);
    expect(fus.indices.length / 3).toBe(prims[0].extras.ASOBO_primitive.PrimitiveCount);
    // Fin vertices only: all above the fuselage crown.
    for (let i = 1; i < fin.positions.length; i += 3) expect(fin.positions[i]).toBeGreaterThanOrEqual(2.5);
    expect(fin.positions.length / 3).toBe(8);
    // Wing vertices only: all at y = 1, |x| >= 1.
    for (let i = 0; i < wing.positions.length; i += 3) {
      expect(wing.positions[i + 1]).toBeCloseTo(1);
      expect(Math.abs(wing.positions[i])).toBeGreaterThanOrEqual(1);
    }
  });

  it('uses only the file name of absolute image URIs and reads MSFT_texture_dds', async () => {
    const doc = await loadGltf(archive, MAIN);
    expect(imageFileForTexture(doc.json, 0)).toBe('TestJet_FUSELAGE_ALBD.PNG.DDS');
    expect(imageFileForTexture(doc.json, 1)).toBe('TestJet_WING_ALBD.PNG.DDS');
    const mats = readMaterials(doc.json);
    expect(mats.map((m) => m.skip)).toEqual([false, false, true]);
  });

  it('hides LOD1+, blurred, light and GSE nodes', () => {
    for (const n of ['Wing_LOD1', 'Prop_Blurred', 'Light_Nav_L', 'nav_light', 'beacon_top', 'GSE_Stairs', 'Strobe_R', 'tail_light']) {
      expect(isHiddenName(n)).toBe(true);
    }
    for (const n of ['Fuselage', 'Wing_LOD0', 'Engine_L']) expect(isHiddenName(n)).toBe(false);
    const nodes = buildNodes({ nodes: [{ name: 'GSE_Cart', children: [1] }, { name: 'wheel' }] });
    expect(hiddenNodes(nodes)).toEqual([true, true]);
  });

  it('traverses parentless nodes outside the scene', () => {
    const nodes = buildNodes({ nodes: [{ name: 'a', translation: [1, 0, 0], children: [1] }, { name: 'b', translation: [0, 1, 0] }, { name: 'orphan', translation: [0, 0, 5] }] });
    const w = computeWorld(nodes);
    expect(new Vector3().setFromMatrixPosition(w[1]).toArray()).toEqual([1, 1, 0]);
    expect(new Vector3().setFromMatrixPosition(w[2]).toArray()).toEqual([0, 0, 5]);
  });

  it('poses animations at ANIM_DEFAULT frames (30 fps)', async () => {
    const doc = await loadGltf(archive, MAIN);
    const nodes = buildNodes(doc.json);
    const poses = sampleDefaultPose(doc, nodes, new Map([['gear_door_anim', 15]]));
    // 15 frames = 0.5 s, halfway from y=0 to y=-2.
    expect(poses.get(4)!.t!.y).toBeCloseTo(-1);
    expect(sampleDefaultPose(doc, nodes, new Map()).size).toBe(0);
  });
});

describe('skinning', () => {
  const nodeWorld = new Matrix4().compose(new Vector3(5, 1, -2), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.3), new Vector3(1, 1, 1));
  const joint = new Matrix4().compose(new Vector3(4, 1, 0), new Quaternion(), new Vector3(1, 1, 1));
  // Babylon-style: inverseBind × jointWorld == meshNodeWorld.
  const inv = joint.clone().invert().multiply(nodeWorld);
  const quadLocal = new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]);
  const joints = new Float32Array(16);
  const weights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);

  it('detects node-equivalent skins', () => {
    expect(isNodeEquivalentSkin([joint], [inv], nodeWorld)).toBe(true);
    expect(isNodeEquivalentSkin([joint], [new Matrix4()], nodeWorld)).toBe(false);
  });

  it('keeps node-local vertices in node space', () => {
    expect(chooseVertexSpace(quadLocal, nodeWorld)).toBe('node');
    const out = skinVertices(quadLocal, null, joints, weights, [joint.clone().multiply(inv)]);
    const c = [0, 0, 0];
    for (let i = 0; i < 12; i++) c[i % 3] += out.positions[i] / 4;
    expect(c[0]).toBeCloseTo(5);
    expect(c[2]).toBeCloseTo(-2);
  });

  it('recognises model-space vertices and does not transform them twice', () => {
    const modelSpace = new Float32Array(quadLocal);
    const v = new Vector3();
    for (let i = 0; i < 12; i += 3) v.fromArray(modelSpace, i).applyMatrix4(nodeWorld).toArray(modelSpace, i);
    expect(chooseVertexSpace(modelSpace, nodeWorld)).toBe('model');
    const pre = nodeWorld.clone().invert();
    // Rest pose: result equals the stored model-space vertices.
    const rest = skinVertices(modelSpace, null, joints, weights, [joint.clone().multiply(inv)], pre);
    for (let i = 0; i < 12; i++) expect(rest.positions[i]).toBeCloseTo(modelSpace[i]);
    // Animated joint moves the part.
    const moved = joint.clone().premultiply(new Matrix4().makeTranslation(0, 2, 0));
    const posed = skinVertices(modelSpace, null, joints, weights, [moved.multiply(inv)], pre);
    for (let i = 1; i < 12; i += 3) expect(posed.positions[i]).toBeCloseTo(modelSpace[i] + 2);
  });
});

describe('anchor mapping', () => {
  it('matches renamed anchors by token similarity', () => {
    const base = ['Wingtip_Left', 'Wingtip_Right', 'Engine_IAE_Blades_L', 'Engine_IAE_Blades_R', 'Fuselage'];
    expect(findAnchor('wingtip_fence_L', base)).toBe('Wingtip_Left');
    expect(findAnchor('wingtip_fence_R', base)).toBe('Wingtip_Right');
    expect(findAnchor('Engine_Blades_L_IAE', base)).toBe('Engine_IAE_Blades_L');
    expect(findAnchor('Totally_Unrelated', base)).toBeUndefined();
    expect(nameSimilarity('Gear_L', 'Gear_R')).toBe(0);
  });
  it('prefers explicit profile mappings', () => {
    expect(findAnchor('tipX', ['A', 'B'], { tipX: 'B' })).toBe('B');
  });
});

describe('model assembly', () => {
  it('places merged parts on their anchor and skips hidden/decal geometry', async () => {
    const [entry] = await listAircraft(archive);
    const r = await resolveAircraft(archive, entry);
    const model = await assembleModel(archive, r, undefined);
    expect(model.log.join()).toContain('wingtip_fence_L -> anchor Wingtip_Left');
    const names = model.parts.map((p) => p.nodeName);
    expect(names).not.toContain('Fuselage_LOD1');
    expect(names).not.toContain('Decal');
    const fence = model.parts.find((p) => p.nodeName === 'fence_mesh')!;
    // Anchor Wingtip_Left is at (8, 1, -0.5); fence spans 1 m above it.
    for (let i = 0; i < fence.positions.length; i += 3) {
      expect(fence.positions[i]).toBeCloseTo(8);
      expect(fence.positions[i + 1]).toBeGreaterThanOrEqual(1 - 1e-6);
      expect(fence.positions[i + 1]).toBeLessThanOrEqual(2 + 1e-6);
    }
    expect(fence.texturePath).toBe('SimObjects/Airplanes/TestJet/texture/TestJet_WING_ALBD.PNG.DDS');
  });
});
