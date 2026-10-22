// Builds a small, fake MSFS aircraft package in memory that uses the same
// quirks as real Asobo-optimized exports: shared index/vertex buffers sliced
// per primitive, half-float UVs in SHORT accessors, byte normals without the
// normalized flag, absolute image URIs, MSFT_texture_dds, a merged glTF on a
// differently named anchor, and an animation with an ANIM_DEFAULT.

import { floatToHalf } from '../../src/gltf/accessors';
import { bc1Header } from '../../src/dds/dds';

const enc = (s: string) => new TextEncoder().encode(s);

class Bin {
  chunks: Uint8Array[] = [];
  length = 0;
  push(bytes: Uint8Array): number {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) this.raw(new Uint8Array(pad));
    const off = this.length;
    this.raw(bytes);
    return off;
  }
  private raw(b: Uint8Array) {
    this.chunks.push(b);
    this.length += b.length;
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }
}

interface Geo {
  pos: number[];
  nrm: number[];
  uv: number[];
  idx: number[];
}

function quad(g: Geo, p: number[][], n: number[], uv: number[][]): void {
  const base = g.pos.length / 3;
  for (let i = 0; i < 4; i++) {
    g.pos.push(...p[i]);
    g.nrm.push(...n);
    g.uv.push(...uv[i]);
  }
  g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Cylinder fuselage along Z: nose at z=+10, tail at z=-10, radius 1, centre y=1.5. */
function fuselage(g: Geo): void {
  const seg = 24, rings = 20;
  const base = g.pos.length / 3;
  for (let r = 0; r <= rings; r++) {
    const z = 10 - (20 * r) / rings;
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const x = Math.cos(a), y = Math.sin(a);
      g.pos.push(x, 1.5 + y, z);
      g.nrm.push(x, y, 0);
      g.uv.push(0.01 + 0.98 * (r / rings), 0.01 + 0.78 * (s / seg));
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < seg; s++) {
      const a = base + r * (seg + 1) + s, b = a + seg + 1;
      g.idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
}

function fin(g: Geo): void {
  // Swept fin above the tail, both faces.
  const p = [[0.05, 2.5, -6], [0.05, 2.5, -10], [0.05, 5.5, -10.5], [0.05, 5.5, -8.5]];
  quad(g, p, [1, 0, 0], [[0.05, 0.99], [0.45, 0.99], [0.45, 0.82], [0.05, 0.82]]);
  quad(g, p.map(([, y, z]) => [-0.05, y, z]).reverse(), [-1, 0, 0], [[0.55, 0.82], [0.95, 0.82], [0.95, 0.99], [0.55, 0.99]]);
}

function wing(g: Geo): void {
  for (const side of [1, -1]) {
    const p = [[side * 1, 1, 2], [side * 8, 1, 0], [side * 8, 1, -1], [side * 1, 1, -2]];
    const u0 = side > 0 ? 0 : 0.47;
    quad(g, p, [0, 1, 0], [[u0, 0], [u0 + 0.45, 0], [u0 + 0.45, 0.5], [u0, 0.5]]);
    quad(g, [...p].reverse(), [0, -1, 0], [[u0, 0.5], [u0 + 0.45, 0.5], [u0 + 0.45, 1], [u0, 1]]);
  }
}

function bc1White(size: number): Uint8Array {
  const blocks = (size / 4) * (size / 4);
  const out = new Uint8Array(128 + blocks * 8);
  out.set(bc1Header(size, size), 0);
  for (let i = 0; i < blocks; i++) {
    const o = 128 + i * 8;
    out[o] = 0xff;
    out[o + 1] = 0xff; // c0 = white
    out[o + 2] = 0xff;
    out[o + 3] = 0xff; // c1 = white
  }
  return out;
}

function mainGltf(): { json: unknown; bin: Uint8Array } {
  // One vertex buffer and one index buffer shared by three primitives.
  const g: Geo = { pos: [], nrm: [], uv: [], idx: [] };
  const ranges: { start: number; count: number; baseVertex: number }[] = [];
  const allIdx: number[] = [];
  for (const build of [fuselage, fin, wing]) {
    const sub: Geo = { pos: [], nrm: [], uv: [], idx: [] };
    build(sub);
    const baseVertex = g.pos.length / 3;
    ranges.push({ start: allIdx.length, count: sub.idx.length / 3, baseVertex });
    allIdx.push(...sub.idx); // indices stay local; BaseVertexIndex is added at draw time
    g.pos.push(...sub.pos);
    g.nrm.push(...sub.nrm);
    g.uv.push(...sub.uv);
  }
  const bin = new Bin();
  const vcount = g.pos.length / 3;
  const posOff = bin.push(new Uint8Array(new Float32Array(g.pos).buffer));
  const nrmBytes = new Int8Array(vcount * 4);
  for (let i = 0; i < vcount; i++) for (let c = 0; c < 3; c++) nrmBytes[i * 4 + c] = Math.round(g.nrm[i * 3 + c] * 127);
  const nrmOff = bin.push(new Uint8Array(nrmBytes.buffer));
  const uvHalf = new Uint16Array(g.uv.map(floatToHalf));
  const uvOff = bin.push(new Uint8Array(uvHalf.buffer));
  const idxOff = bin.push(new Uint8Array(new Uint32Array(allIdx).buffer));
  // Gear door node animated by "gear_door_anim".
  const animIn = bin.push(new Uint8Array(new Float32Array([0, 1]).buffer));
  const animOut = bin.push(new Uint8Array(new Float32Array([0, 0, 0, 0, -2, 0]).buffer));
  const binBytes = bin.bytes();
  const json = {
    asset: { version: '2.0', generator: 'synthetic', extensions: { ASOBO_asset_optimized: { BoundingBoxMin: [0, 0, 0] } } },
    extensionsUsed: ['ASOBO_asset_optimized', 'MSFT_texture_dds'],
    buffers: [{ uri: 'TestJet_LOD00.bin', byteLength: binBytes.length }],
    bufferViews: [
      { buffer: 0, byteOffset: posOff, byteLength: vcount * 12 },
      { buffer: 0, byteOffset: nrmOff, byteLength: vcount * 4, byteStride: 4 },
      { buffer: 0, byteOffset: uvOff, byteLength: vcount * 4 },
      { buffer: 0, byteOffset: idxOff, byteLength: allIdx.length * 4 },
      { buffer: 0, byteOffset: animIn, byteLength: 8 },
      { buffer: 0, byteOffset: animOut, byteLength: 24 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vcount, type: 'VEC3' },
      { bufferView: 1, componentType: 5120, count: vcount, type: 'VEC3' },
      { bufferView: 2, componentType: 5122, count: vcount, type: 'VEC2' },
      { bufferView: 3, componentType: 5125, count: allIdx.length, type: 'SCALAR' },
      { bufferView: 4, componentType: 5126, count: 2, type: 'SCALAR' },
      { bufferView: 5, componentType: 5126, count: 2, type: 'VEC3' },
    ],
    images: [
      { uri: 'C:\\Exporter\\Work\\TEXTURE\\TestJet_FUSELAGE_ALBD.PNG.DDS' },
      { uri: 'D:/x/TestJet_WING_ALBD.PNG.DDS' },
    ],
    textures: [{ extensions: { MSFT_texture_dds: { source: 0 } } }, { extensions: { MSFT_texture_dds: { source: 1 } } }],
    materials: [
      { name: 'FUSE', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { name: 'WING', pbrMetallicRoughness: { baseColorTexture: { index: 1 } } },
      { name: 'DECAL', extensions: { ASOBO_material_blend_gbuffer: {} } },
    ],
    meshes: [
      {
        primitives: ranges.map((r, i) => ({
          attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
          indices: 3,
          material: i === 2 ? 1 : 0,
          extras: { ASOBO_primitive: { StartIndex: r.start, PrimitiveCount: r.count, BaseVertexIndex: r.baseVertex } },
        })),
      },
      { primitives: [{ attributes: { POSITION: 0 }, indices: 3, material: 2 }] },
    ],
    nodes: [
      { name: 'Root', children: [1, 2, 3, 4] },
      { name: 'Fuselage', mesh: 0 },
      { name: 'Wingtip_Left', translation: [8, 1, -0.5] },
      { name: 'Fuselage_LOD1', mesh: 0 },
      { name: 'gear_door', translation: [0, 0, 0] },
      { name: 'Decal', mesh: 1 },
    ],
    scenes: [{ nodes: [0] }],
    scene: 0,
    animations: [
      { name: 'gear_door_anim', channels: [{ sampler: 0, target: { node: 4, path: 'translation' } }], samplers: [{ input: 4, output: 5, interpolation: 'LINEAR' }] },
    ],
  };
  return { json, bin: binBytes };
}

function mergedGltf(): { json: unknown; bin: Uint8Array } {
  const g: Geo = { pos: [], nrm: [], uv: [], idx: [] };
  // Vertical fence 1 m tall above the anchor, in anchor-local space.
  quad(g, [[0, 0, 0.3], [0, 0, -0.3], [0, 1, -0.5], [0, 1, 0.1]], [1, 0, 0], [[0.96, 0.9], [1, 0.9], [1, 1], [0.96, 1]]);
  const bin = new Bin();
  const vc = g.pos.length / 3;
  const p = bin.push(new Uint8Array(new Float32Array(g.pos).buffer));
  const n = bin.push(new Uint8Array(new Float32Array(g.nrm).buffer));
  const u = bin.push(new Uint8Array(new Float32Array(g.uv).buffer));
  const ix = bin.push(new Uint8Array(new Uint16Array(g.idx).buffer));
  const b = bin.bytes();
  return {
    json: {
      asset: { version: '2.0' },
      buffers: [{ uri: 'parts.bin', byteLength: b.length }],
      bufferViews: [
        { buffer: 0, byteOffset: p, byteLength: vc * 12 },
        { buffer: 0, byteOffset: n, byteLength: vc * 12 },
        { buffer: 0, byteOffset: u, byteLength: vc * 8 },
        { buffer: 0, byteOffset: ix, byteLength: g.idx.length * 2 },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: vc, type: 'VEC3' },
        { bufferView: 1, componentType: 5126, count: vc, type: 'VEC3' },
        { bufferView: 2, componentType: 5126, count: vc, type: 'VEC2' },
        { bufferView: 3, componentType: 5123, count: g.idx.length, type: 'SCALAR' },
      ],
      images: [{ uri: 'TestJet_WING_ALBD.PNG.DDS' }],
      textures: [{ source: 0 }],
      materials: [{ name: 'TIP', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
      // The hierarchy sits outside scenes[].nodes, and the root's own transform is replaced by the anchor's.
      nodes: [{ name: 'wingtip_fence_L', translation: [100, 100, 100], children: [1] }, { name: 'fence_mesh', mesh: 0 }],
      scenes: [{ nodes: [] }],
    },
    bin: b,
  };
}

export function syntheticPackage(prefix = 'test-aircraft-pkg/', texSize = 64): Record<string, Uint8Array> {
  const main = mainGltf();
  const merged = mergedGltf();
  const ac = 'SimObjects/Airplanes/TestJet';
  const files: Record<string, Uint8Array> = {
    'manifest.json': enc(JSON.stringify({ title: 'Test Jet', package_version: '1.2.3', minimum_game_version: '1.30.0', content_type: 'AIRCRAFT' })),
    'layout.json': enc('{"content":[]}'),
    [`${ac}/aircraft.cfg`]: enc(
      '[VERSION]\nmajor=1\n\n[FLTSIM.0]\ntitle="Test Jet House" ; comment\nmodel=""\ntexture=""\nui_manufacturer="TestCo"\nui_type="TJ-1"\natc_id_enable=0\n',
    ),
    [`${ac}/model/model.cfg`]: enc('[models]\nexterior=TestJet.xml\ninterior=TestJet_Interior.xml\n'),
    [`${ac}/model/TestJet.xml`]: enc(
      `<?xml version="1.0"?>
<ModelInfo>
  <LODS><LOD minSize="10" ModelFile="TestJet_LOD00.gltf"/><LOD minSize="1" ModelFile="TestJet_LOD01.gltf"/></LODS>
  <MergeModel>..\\..\\TestJet_Parts\\model\\parts.gltf</MergeModel>
  <Behaviors><IncludeBase RelativeFile="TestJet_anims.xml"/></Behaviors>
</ModelInfo>`,
    ),
    [`${ac}/model/TestJet_anims.xml`]: enc(
      `<ModelBehaviors><Component ID="door"><UseTemplate Name="X"><ANIM_NAME>gear_door_anim</ANIM_NAME><ANIM_DEFAULT>15</ANIM_DEFAULT></UseTemplate></Component></ModelBehaviors>`,
    ),
    [`${ac}/model/TestJet_LOD00.gltf`]: enc(JSON.stringify(main.json)),
    [`${ac}/model/TestJet_LOD00.bin`]: main.bin,
    [`${ac}/texture/texture.cfg`]: enc('[fltsim]\nfallback.1=..\\..\\..\\..\\texture\\DetailMap\nfallback.2=..\\..\\..\\..\\texture\n'),
    [`${ac}/texture/TestJet_FUSELAGE_ALBD.PNG.DDS`]: bc1White(texSize),
    [`${ac}/texture/TestJet_WING_ALBD.PNG.DDS`]: bc1White(texSize / 2),
    'SimObjects/Airplanes/TestJet_Parts/model/parts.gltf': enc(JSON.stringify(merged.json)),
    'SimObjects/Airplanes/TestJet_Parts/model/parts.bin': merged.bin,
    'SimObjects/Airplanes/TestJet_Livery/aircraft.cfg': enc('[VARIATION]\nbase_container="..\\TestJet"\n[FLTSIM.0]\ntitle="Existing livery"\n'),
  };
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [prefix + k, v]));
}
