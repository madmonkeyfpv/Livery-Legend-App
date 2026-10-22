import { Matrix4, Vector3 } from 'three';

export type VertexSpace = 'node' | 'model';

/** True when `jointWorld[i] × inverseBind[i] == meshNodeWorld` for every joint. */
export function isNodeEquivalentSkin(jointWorld: Matrix4[], inverseBind: Matrix4[], meshNodeWorld: Matrix4, eps = 1e-3): boolean {
  const m = new Matrix4();
  for (let i = 0; i < jointWorld.length; i++) {
    m.multiplyMatrices(jointWorld[i], inverseBind[i]);
    for (let k = 0; k < 16; k++) {
      const scale = Math.max(1, Math.abs(meshNodeWorld.elements[k]));
      if (Math.abs(m.elements[k] - meshNodeWorld.elements[k]) > eps * scale) return false;
    }
  }
  return true;
}

function centroid(p: Float32Array): Vector3 {
  const c = new Vector3();
  const n = p.length / 3;
  for (let i = 0; i < p.length; i += 3) c.set(c.x + p[i], c.y + p[i + 1], c.z + p[i + 2]);
  return n ? c.multiplyScalar(1 / n) : c;
}

/**
 * For "node-equivalent" skins (Babylon 3ds Max exporter) vertex space is
 * ambiguous: some meshes are stored in model space, others node-local. Try
 * both and keep the one whose centre lies nearer the node's world origin.
 */
export function chooseVertexSpace(positions: Float32Array, meshNodeWorld: Matrix4): VertexSpace {
  const origin = new Vector3().setFromMatrixPosition(meshNodeWorld);
  const c = centroid(positions);
  const asNode = c.clone().applyMatrix4(meshNodeWorld);
  return asNode.distanceTo(origin) <= c.distanceTo(origin) ? 'node' : 'model';
}

/**
 * Linear blend skinning to world space. `jointMatrices[i]` is
 * posedJointWorld × inverseBind. When `preTransform` is given it maps the
 * stored vertices into the skin's bind space first (used for model-space
 * vertices on a node-equivalent skin: preTransform = inverse(restNodeWorld)).
 */
export function skinVertices(
  positions: Float32Array,
  normals: Float32Array | null,
  joints: Float32Array,
  weights: Float32Array,
  jointMatrices: Matrix4[],
  preTransform?: Matrix4,
): { positions: Float32Array; normals: Float32Array | null } {
  const n = positions.length / 3;
  const outP = new Float32Array(n * 3);
  const outN = normals ? new Float32Array(n * 3) : null;
  const v = new Vector3();
  const nv = new Vector3();
  const acc = new Vector3();
  const accN = new Vector3();
  const tmp = new Vector3();
  const preN = preTransform ? new Matrix4().copy(preTransform).invert().transpose() : undefined;
  const nmats = jointMatrices.map((m) => new Matrix4().copy(m).invert().transpose());
  for (let i = 0; i < n; i++) {
    v.fromArray(positions, i * 3);
    if (preTransform) v.applyMatrix4(preTransform);
    if (normals) {
      nv.fromArray(normals, i * 3);
      if (preN) nv.applyMatrix4(preN);
    }
    acc.set(0, 0, 0);
    accN.set(0, 0, 0);
    let wsum = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights[i * 4 + k];
      if (w <= 0) continue;
      const j = joints[i * 4 + k];
      const m = jointMatrices[j];
      if (!m) continue;
      tmp.copy(v).applyMatrix4(m);
      acc.addScaledVector(tmp, w);
      if (normals) accN.addScaledVector(tmp.copy(nv).applyMatrix4(nmats[j]), w);
      wsum += w;
    }
    if (wsum > 0) acc.multiplyScalar(1 / wsum);
    else acc.copy(v);
    acc.toArray(outP, i * 3);
    if (outN) (wsum > 0 ? accN : nv).normalize().toArray(outN, i * 3);
  }
  return { positions: outP, normals: outN };
}

/** Transform positions and normals by a matrix. */
export function transformVertices(
  positions: Float32Array,
  normals: Float32Array | null,
  m: Matrix4,
): { positions: Float32Array; normals: Float32Array | null } {
  const outP = new Float32Array(positions.length);
  const v = new Vector3();
  for (let i = 0; i < positions.length; i += 3) v.fromArray(positions, i).applyMatrix4(m).toArray(outP, i);
  let outN: Float32Array | null = null;
  if (normals) {
    outN = new Float32Array(normals.length);
    const nm = new Matrix4().copy(m).invert().transpose();
    for (let i = 0; i < normals.length; i += 3) v.fromArray(normals, i).applyMatrix4(nm).normalize().toArray(outN, i);
  }
  return { positions: outP, normals: outN };
}
