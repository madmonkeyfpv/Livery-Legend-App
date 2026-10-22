import { Matrix4 } from 'three';
import type { Archive } from '../zip/archive';
import { readAccessor } from '../gltf/accessors';
import {
  buildNodes,
  computeWorld,
  extractPrimitive,
  hiddenNodes,
  loadGltf,
  readMaterials,
  type MaterialInfo,
} from '../gltf/doc';
import { sampleDefaultPose } from '../gltf/anim';
import { chooseVertexSpace, isNodeEquivalentSkin, skinVertices, transformVertices } from '../gltf/skin';
import { findAnchor } from '../gltf/anchors';
import { findTexture, type ResolvedAircraft } from './discover';
import type { AircraftProfile } from './profile';
import { dirname, joinPath } from '../util/path';

export interface Part {
  id: number;
  nodeName: string;
  source: string;
  /** World-space positions in the default animation pose. */
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array | null;
  indices: Uint32Array;
  material: MaterialInfo;
  /** Base colour texture file name as referenced by the glTF. */
  texture?: string;
  /** Resolved archive path of that texture, if found. */
  texturePath?: string;
}

export interface AssembledModel {
  parts: Part[];
  log: string[];
}

export function computeNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const n = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      n[k] += nx;
      n[k + 1] += ny;
      n[k + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

export async function assembleModel(
  archive: Archive,
  ac: ResolvedAircraft,
  profile: AircraftProfile | undefined,
  onProgress: (msg: string) => void = () => {},
): Promise<AssembledModel> {
  if (!ac.mainGltf) throw new Error('No exterior glTF model could be resolved for this aircraft.');
  const log: string[] = [];
  const parts: Part[] = [];
  const defaults = new Map(ac.animDefaults);
  for (const [k, v] of Object.entries(profile?.animDefaults ?? {})) defaults.set(k.toLowerCase(), v);

  let baseNames: string[] = [];
  let baseWorld: Matrix4[] = [];
  let baseRest: Matrix4[] = [];

  const files = [ac.mainGltf, ...ac.mergeGltfs];
  for (let fi = 0; fi < files.length; fi++) {
    const path = files[fi];
    onProgress(`Reading ${path}`);
    const doc = await loadGltf(archive, path);
    const nodes = buildNodes(doc.json);
    const poses = sampleDefaultPose(doc, nodes, defaults);
    let override: Map<number, Matrix4> | undefined;
    let overrideRest: Map<number, Matrix4> | undefined;
    if (fi > 0) {
      override = new Map();
      overrideRest = new Map();
      for (const n of nodes) {
        if (n.parent >= 0) continue;
        const anchor = findAnchor(n.name, baseNames, profile?.anchors);
        if (!anchor) continue;
        const ai = baseNames.indexOf(anchor);
        override.set(n.index, baseWorld[ai]);
        overrideRest.set(n.index, baseRest[ai]);
        log.push(`Merged ${n.name} -> anchor ${anchor}`);
      }
    }
    const world = computeWorld(nodes, poses, override);
    const rest = computeWorld(nodes, undefined, overrideRest);
    if (fi === 0) {
      baseNames = nodes.map((n) => n.name);
      baseWorld = world;
      baseRest = rest;
    }
    const hidden = hiddenNodes(nodes);
    const mats = readMaterials(doc.json);
    const chain = [...ac.textureChain, joinPath(dirname(path), '../texture')];
    const cache = new Map();
    for (const node of nodes) {
      if (node.mesh === undefined || hidden[node.index]) continue;
      const mesh = doc.json.meshes?.[node.mesh];
      if (!mesh) continue;
      for (const prim of mesh.primitives ?? []) {
        if (prim.mode !== undefined && prim.mode !== 4) continue;
        const mat: MaterialInfo = prim.material !== undefined && mats[prim.material]
          ? mats[prim.material]
          : { index: -1, name: 'default', baseColorFactor: [0.8, 0.8, 0.8, 1], alphaMode: 'OPAQUE', doubleSided: false, skip: false };
        if (mat.skip) continue;
        const p = extractPrimitive(doc, prim, cache);
        if (!p.indices.length) continue;
        let out: { positions: Float32Array; normals: Float32Array | null };
        const skin = node.skin !== undefined ? doc.json.skins?.[node.skin] : undefined;
        if (skin && p.joints && p.weights) {
          const jointIdx: number[] = skin.joints;
          const ib = skin.inverseBindMatrices !== undefined
            ? readAccessor(doc.json, doc.buffers, skin.inverseBindMatrices).data
            : undefined;
          const inv = jointIdx.map((_, i) => (ib ? new Matrix4().fromArray(ib, i * 16) : new Matrix4()));
          const jointRest = jointIdx.map((j) => rest[j]);
          const jointMats = jointIdx.map((j, i) => world[j].clone().multiply(inv[i]));
          let pre: Matrix4 | undefined;
          if (isNodeEquivalentSkin(jointRest, inv, rest[node.index])) {
            const space = chooseVertexSpace(p.positions, rest[node.index]);
            if (space === 'model') pre = rest[node.index].clone().invert();
          }
          out = skinVertices(p.positions, p.normals, p.joints, p.weights, jointMats, pre);
        } else {
          out = transformVertices(p.positions, p.normals, world[node.index]);
        }
        const tex = mat.baseColorImage;
        parts.push({
          id: parts.length,
          nodeName: node.name,
          source: path,
          positions: out.positions,
          normals: out.normals ?? computeNormals(out.positions, p.indices),
          uvs: p.uvs,
          indices: p.indices,
          material: mat,
          texture: tex,
          texturePath: tex ? findTexture(archive, chain, tex) : undefined,
        });
      }
    }
  }
  return { parts, log };
}
