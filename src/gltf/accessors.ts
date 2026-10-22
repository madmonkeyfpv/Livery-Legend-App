// glTF accessor decoding, including the Asobo "optimized" quirks:
// UVs as half-floats in SHORT (5122) accessors and normals as signed bytes
// that must be divided by 127 even when not flagged normalized.

/* eslint-disable @typescript-eslint/no-explicit-any */
export type GltfJson = any;

export const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

export function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const f = h & 0x3ff;
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}

export function floatToHalf(v: number): number {
  const f32 = new Float32Array([v]);
  const x = new Uint32Array(f32.buffer)[0];
  const sign = (x >> 16) & 0x8000;
  const e = ((x >> 23) & 0xff) - 127 + 15;
  const m = x & 0x7fffff;
  if (e <= 0) {
    if (e < -10) return sign;
    return sign | ((((m | 0x800000) >> (1 - e)) + 0x1000) >> 13);
  }
  if (e >= 31) return sign | 0x7c00;
  // Rounding may carry into the exponent, which is the correct result.
  return sign + ((e << 10) | (m >> 13)) + ((m >> 12) & 1);
}

export interface DecodeOptions {
  /** Interpret SHORT components as IEEE half floats. */
  halfFloat?: boolean;
  /** Force normalisation of integer components (bytes /127, shorts /32767, ...). */
  normalize?: boolean;
}

export function readAccessor(
  json: GltfJson,
  buffers: Uint8Array[],
  index: number,
  opts: DecodeOptions = {},
): { data: Float32Array; itemSize: number; count: number } {
  const acc = json.accessors[index];
  const itemSize = COMPONENTS[acc.type];
  const count: number = acc.count;
  const out = new Float32Array(count * itemSize);
  if (acc.bufferView === undefined) return { data: out, itemSize, count };
  const bv = json.bufferViews[acc.bufferView];
  const buf = buffers[bv.buffer];
  const compBytes = BYTES[acc.componentType];
  const stride = bv.byteStride || compBytes * itemSize;
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const norm = opts.normalize ?? !!acc.normalized;
  const ct: number = acc.componentType;
  for (let i = 0; i < count; i++) {
    const o = base + i * stride;
    for (let c = 0; c < itemSize; c++) {
      const p = o + c * compBytes;
      let v: number;
      switch (ct) {
        case 5126:
          v = dv.getFloat32(p, true);
          break;
        case 5120:
          v = dv.getInt8(p);
          if (norm) v = Math.max(v / 127, -1);
          break;
        case 5121:
          v = dv.getUint8(p);
          if (norm) v /= 255;
          break;
        case 5122:
          if (opts.halfFloat) v = halfToFloat(dv.getUint16(p, true));
          else {
            v = dv.getInt16(p, true);
            if (norm) v = Math.max(v / 32767, -1);
          }
          break;
        case 5123:
          v = dv.getUint16(p, true);
          if (norm) v /= 65535;
          break;
        case 5125:
          v = dv.getUint32(p, true);
          break;
        default:
          throw new Error(`Unsupported componentType ${ct}`);
      }
      out[i * itemSize + c] = v;
    }
  }
  return { data: out, itemSize, count };
}

export function readIndices(json: GltfJson, buffers: Uint8Array[], index: number): Uint32Array {
  const acc = json.accessors[index];
  const bv = json.bufferViews[acc.bufferView];
  const buf = buffers[bv.buffer];
  const base = buf.byteOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const out = new Uint32Array(acc.count);
  const dv = new DataView(buf.buffer);
  const size = BYTES[acc.componentType];
  const stride = bv.byteStride || size;
  for (let i = 0; i < acc.count; i++) {
    const p = base + i * stride;
    out[i] = size === 1 ? dv.getUint8(p) : size === 2 ? dv.getUint16(p, true) : dv.getUint32(p, true);
  }
  return out;
}
