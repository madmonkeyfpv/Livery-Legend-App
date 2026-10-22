import { Quaternion, Vector3 } from 'three';
import { readAccessor } from './accessors';
import type { GltfDoc, NodeInfo, Pose } from './doc';

/** MSFS animation frames run at 30 per second. */
export const FRAMES_PER_SECOND = 30;

function sample(times: Float32Array, values: Float32Array, size: number, t: number, cubic: boolean, interp: string): number[] {
  const stride = cubic ? size * 3 : size;
  const off = cubic ? size : 0; // cubic spline: [inTangent, value, outTangent]
  const at = (k: number) => Array.from(values.subarray(k * stride + off, k * stride + off + size));
  const n = times.length;
  if (n === 0) return [];
  if (t <= times[0]) return at(0);
  if (t >= times[n - 1]) return at(n - 1);
  let k = 0;
  while (k < n - 2 && times[k + 1] < t) k++;
  const a = at(k);
  if (interp === 'STEP') return a;
  const b = at(k + 1);
  const u = (t - times[k]) / (times[k + 1] - times[k] || 1);
  if (size === 4) {
    const q = new Quaternion().fromArray(a).slerp(new Quaternion().fromArray(b), u);
    return q.toArray();
  }
  return a.map((v, i) => v + (b[i] - v) * u);
}

/**
 * Node poses with each animation sampled at its default frame. Animations not
 * listed in `defaults` keep the glTF's stored transforms (the rest pose).
 */
export function sampleDefaultPose(doc: GltfDoc, nodes: NodeInfo[], defaults: Map<string, number>): Map<number, Pose> {
  const poses = new Map<number, Pose>();
  for (const anim of doc.json.animations ?? []) {
    const frame = defaults.get(String(anim.name ?? '').toLowerCase());
    if (frame === undefined) continue;
    const t = frame / FRAMES_PER_SECOND;
    for (const ch of anim.channels ?? []) {
      const node = ch.target?.node;
      const path = ch.target?.path;
      if (node === undefined || !nodes[node] || path === 'weights') continue;
      const sampler = anim.samplers[ch.sampler];
      const times = readAccessor(doc.json, doc.buffers, sampler.input).data;
      const out = readAccessor(doc.json, doc.buffers, sampler.output);
      const interp = sampler.interpolation ?? 'LINEAR';
      const v = sample(times, out.data, out.itemSize, t, interp === 'CUBICSPLINE', interp);
      if (!v.length) continue;
      const p = poses.get(node) ?? {};
      if (path === 'translation') p.t = new Vector3().fromArray(v);
      else if (path === 'rotation') p.r = new Quaternion().fromArray(v).normalize();
      else if (path === 'scale') p.s = new Vector3().fromArray(v);
      poses.set(node, p);
    }
  }
  return poses;
}
