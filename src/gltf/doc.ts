import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Archive } from '../zip/archive';
import { basename, dirname, joinPath } from '../util/path';
import { readAccessor, readIndices, type GltfJson } from './accessors';
import { decodeText } from '../util/text';

export interface GltfDoc {
  path: string;
  json: GltfJson;
  buffers: Uint8Array[];
  optimized: boolean;
}

export async function loadGltf(archive: Archive, path: string): Promise<GltfDoc> {
  const json = JSON.parse(decodeText(await archive.read(path)));
  const dir = dirname(path);
  const buffers: Uint8Array[] = [];
  for (const b of json.buffers ?? []) {
    const uri: string = b.uri ?? '';
    if (uri.startsWith('data:')) {
      const b64 = uri.slice(uri.indexOf(',') + 1);
      buffers.push(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      continue;
    }
    const p = archive.resolve(joinPath(dir, decodeURIComponent(uri))) ?? archive.resolve(joinPath(dir, basename(uri)));
    if (!p) throw new Error(`glTF buffer not found: ${uri} (from ${path})`);
    buffers.push(await archive.read(p));
  }
  return { path, json, buffers, optimized: isOptimized(json) };
}

export function isOptimized(json: GltfJson): boolean {
  return !!json.asset?.extensions?.ASOBO_asset_optimized || (json.extensionsUsed ?? []).includes('ASOBO_asset_optimized');
}

// ---------------------------------------------------------------- nodes

export interface NodeInfo {
  index: number;
  name: string;
  parent: number;
  children: number[];
  mesh?: number;
  skin?: number;
  t: Vector3;
  r: Quaternion;
  s: Vector3;
  /** Set when the node uses `matrix` instead of TRS. */
  matrix?: Matrix4;
}

export function buildNodes(json: GltfJson): NodeInfo[] {
  const nodes: NodeInfo[] = (json.nodes ?? []).map((n: GltfJson, index: number) => {
    const info: NodeInfo = {
      index,
      name: n.name ?? `node${index}`,
      parent: -1,
      children: n.children ?? [],
      mesh: n.mesh,
      skin: n.skin,
      t: new Vector3().fromArray(n.translation ?? [0, 0, 0]),
      r: new Quaternion().fromArray(n.rotation ?? [0, 0, 0, 1]),
      s: new Vector3().fromArray(n.scale ?? [1, 1, 1]),
    };
    if (n.matrix) {
      info.matrix = new Matrix4().fromArray(n.matrix);
      info.matrix.decompose(info.t, info.r, info.s);
    }
    return info;
  });
  for (const n of nodes) for (const c of n.children) if (nodes[c]) nodes[c].parent = n.index;
  return nodes;
}

export interface Pose {
  t?: Vector3;
  r?: Quaternion;
  s?: Vector3;
}

export function localMatrix(n: NodeInfo, pose?: Pose): Matrix4 {
  if (n.matrix && !pose) return n.matrix.clone();
  return new Matrix4().compose(pose?.t ?? n.t, pose?.r ?? n.r, pose?.s ?? n.s);
}

/**
 * World matrices for every node. Traverses every parentless node, not only
 * `scenes[].nodes`: merged MSFS glTFs can have mesh nodes outside the scene.
 */
export function computeWorld(nodes: NodeInfo[], poses?: Map<number, Pose>, rootOverride?: Map<number, Matrix4>): Matrix4[] {
  const world: Matrix4[] = new Array(nodes.length);
  const visit = (i: number, parent: Matrix4 | null) => {
    const n = nodes[i];
    const over = rootOverride?.get(i);
    const local = localMatrix(n, poses?.get(i));
    world[i] = over ? over.clone() : parent ? parent.clone().multiply(local) : local;
    for (const c of n.children) if (nodes[c] && !world[c]) visit(c, world[i]);
  };
  for (const n of nodes) if (n.parent < 0) visit(n.index, null);
  for (let i = 0; i < nodes.length; i++) if (!world[i]) world[i] = localMatrix(nodes[i]);
  return world;
}

// ---------------------------------------------------------------- primitives

export interface PrimitiveData {
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  joints: Float32Array | null;
  weights: Float32Array | null;
  indices: Uint32Array;
  material: number | undefined;
}

type Cache = Map<string, { data: Float32Array; itemSize: number } | Uint32Array>;

function cachedAttr(doc: GltfDoc, cache: Cache, index: number, semantic: string) {
  const key = `a${index}`;
  let v = cache.get(key) as { data: Float32Array; itemSize: number } | undefined;
  if (!v) {
    const acc = doc.json.accessors[index];
    const ct = acc.componentType;
    if (semantic.startsWith('TEXCOORD')) {
      v = readAccessor(doc.json, doc.buffers, index, { halfFloat: doc.optimized && ct === 5122 });
    } else if (semantic === 'NORMAL' || semantic === 'TANGENT') {
      v = readAccessor(doc.json, doc.buffers, index, { normalize: ct !== 5126 });
    } else if (semantic.startsWith('WEIGHTS')) {
      v = readAccessor(doc.json, doc.buffers, index, { normalize: ct !== 5126 });
    } else v = readAccessor(doc.json, doc.buffers, index);
    cache.set(key, v);
  }
  return v;
}

export interface AsoboSlice {
  StartIndex: number;
  PrimitiveCount: number;
  BaseVertexIndex: number;
}

export function asoboSlice(prim: GltfJson): AsoboSlice | undefined {
  const a = prim.extras?.ASOBO_primitive;
  if (!a || a.PrimitiveCount === undefined) return undefined;
  return { StartIndex: a.StartIndex ?? 0, PrimitiveCount: a.PrimitiveCount, BaseVertexIndex: a.BaseVertexIndex ?? 0 };
}

/**
 * Extract one primitive. In Asobo-optimized files all primitives of a mesh share
 * one index and one vertex buffer; each draws `PrimitiveCount` triangles from
 * `StartIndex`, adding `BaseVertexIndex` to every index. The result is
 * compacted to just the vertices the slice uses.
 */
export function extractPrimitive(doc: GltfDoc, prim: GltfJson, cache: Cache = new Map()): PrimitiveData {
  const attrs = prim.attributes ?? {};
  const pos = cachedAttr(doc, cache, attrs.POSITION, 'POSITION');
  const vcount = pos.data.length / pos.itemSize;
  let indices: Uint32Array;
  if (prim.indices !== undefined) {
    const key = `i${prim.indices}`;
    let all = cache.get(key) as Uint32Array | undefined;
    if (!all) cache.set(key, (all = readIndices(doc.json, doc.buffers, prim.indices)));
    const sl = asoboSlice(prim);
    if (sl) {
      const start = sl.StartIndex;
      const end = Math.min(all.length, start + sl.PrimitiveCount * 3);
      indices = new Uint32Array(end - start);
      for (let i = start; i < end; i++) indices[i - start] = all[i] + sl.BaseVertexIndex;
    } else indices = all.slice();
  } else {
    indices = new Uint32Array(vcount);
    for (let i = 0; i < vcount; i++) indices[i] = i;
  }

  // Compact to used vertices.
  const remap = new Int32Array(vcount).fill(-1);
  const used: number[] = [];
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (v >= vcount) {
      indices[i] = 0;
      continue;
    }
    if (remap[v] < 0) {
      remap[v] = used.length;
      used.push(v);
    }
    indices[i] = remap[v];
  }
  const gather = (a: { data: Float32Array; itemSize: number } | undefined, size: number): Float32Array | null => {
    if (!a) return null;
    const out = new Float32Array(used.length * size);
    for (let i = 0; i < used.length; i++) {
      const src = used[i] * a.itemSize;
      for (let c = 0; c < size; c++) out[i * size + c] = c < a.itemSize ? a.data[src + c] : 0;
    }
    return out;
  };
  const get = (sem: string) => (attrs[sem] !== undefined ? cachedAttr(doc, cache, attrs[sem], sem) : undefined);
  return {
    positions: gather(pos, 3)!,
    normals: gather(get('NORMAL'), 3),
    uvs: gather(get('TEXCOORD_0'), 2),
    joints: gather(get('JOINTS_0'), 4),
    weights: gather(get('WEIGHTS_0'), 4),
    indices,
    material: prim.material,
  };
}

// ---------------------------------------------------------------- materials

export interface MaterialInfo {
  index: number;
  name: string;
  /** Base colour texture file name (no directory). */
  baseColorImage?: string;
  baseColorFactor: [number, number, number, number];
  alphaMode: 'OPAQUE' | 'MASK' | 'BLEND';
  doubleSided: boolean;
  /** Invisible or decal (blend_gbuffer) materials are not drawn or painted. */
  skip: boolean;
}

export function imageFileForTexture(json: GltfJson, texIndex: number | undefined): string | undefined {
  if (texIndex === undefined) return undefined;
  const tex = json.textures?.[texIndex];
  if (!tex) return undefined;
  const src = tex.source ?? tex.extensions?.MSFT_texture_dds?.source;
  const img = src !== undefined ? json.images?.[src] : undefined;
  const uri: string | undefined = img?.uri ?? img?.name;
  // Asobo writes absolute exporter paths; only the file name matters.
  return uri ? basename(decodeURIComponent(uri)) : undefined;
}

export function readMaterials(json: GltfJson): MaterialInfo[] {
  return (json.materials ?? []).map((m: GltfJson, index: number) => {
    const ext = m.extensions ?? {};
    const pbr = m.pbrMetallicRoughness ?? {};
    return {
      index,
      name: m.name ?? `material${index}`,
      baseColorImage: imageFileForTexture(json, pbr.baseColorTexture?.index),
      baseColorFactor: pbr.baseColorFactor ?? [1, 1, 1, 1],
      alphaMode: m.alphaMode ?? 'OPAQUE',
      doubleSided: !!m.doubleSided,
      skip: !!(ext.ASOBO_material_invisible || ext.ASOBO_material_blend_gbuffer),
    };
  });
}

// ---------------------------------------------------------------- visibility

const HIDDEN = [/_LOD[1-9]\d*/i, /blurred/i, /_light/i, /beacon/i, /strobe/i, /nav_/i, /GSE_/i];

export function isHiddenName(name: string): boolean {
  return HIDDEN.some((r) => r.test(name));
}

/** Hidden if the node or any ancestor matches a hidden pattern. */
export function hiddenNodes(nodes: NodeInfo[]): boolean[] {
  const out = new Array<boolean>(nodes.length).fill(false);
  const visit = (i: number, hidden: boolean) => {
    out[i] = hidden || isHiddenName(nodes[i].name);
    for (const c of nodes[i].children) if (nodes[c]) visit(c, out[i]);
  };
  for (const n of nodes) if (n.parent < 0) visit(n.index, false);
  return out;
}
