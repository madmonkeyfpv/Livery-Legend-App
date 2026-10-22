import type { Part } from '../msfs/assemble';
import { PART_CLASSES, type AircraftProfile, type PartClass } from '../msfs/profile';
import { crownAt, halfWidthAt, keelAt, type SideFrame } from './frame';
import { basename } from '../util/path';

export const CLS = Object.fromEntries(PART_CLASSES.map((c, i) => [c, i])) as Record<PartClass, number>;

function classByName(name: string, profile?: AircraftProfile): PartClass | undefined {
  for (const [re, cls] of Object.entries(profile?.nodeClasses ?? {})) {
    if (new RegExp(re, 'i').test(name)) return cls;
  }
  if (/blade|fan_|_fan|propeller|prop_/i.test(name)) return 'other';
  if (/pylon/i.test(name)) return 'pylon';
  if (/nacelle|cowl|engine|(^|_)eng(_|$)|reverser|exhaust|inlet/i.test(name)) return 'engine';
  if (/wingtip|winglet|sharklet|fence/i.test(name)) return 'wingtip';
  if (/gear|wheel|tire|tyre|strut|brake|oleo/i.test(name)) return 'gear';
  return undefined;
}

/** Unnamed engine nacelles: round, forward-pointing boxes outboard of the fuselage. */
function engineNodes(parts: Part[], f: SideFrame): Set<string> {
  const boxes = new Map<string, number[]>();
  for (const p of parts) {
    const b = boxes.get(p.nodeName) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const pos = p.positions;
    for (let i = 0; i < pos.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        b[k] = Math.min(b[k], pos[i + k]);
        b[k + 3] = Math.max(b[k + 3], pos[i + k]);
      }
    }
    boxes.set(p.nodeName, b);
  }
  const out = new Set<string>();
  for (const [name, b] of boxes) {
    const ex = b[3] - b[0], ey = b[4] - b[1], ez = b[5] - b[2];
    const cx = Math.abs((b[0] + b[3]) / 2);
    const ratio = ex / Math.max(ey, 1e-6);
    if (cx > 1.3 * f.hw0 && cx < 0.8 * f.semispan && ratio > 0.6 && ratio < 1.6 && ez > 0.9 * Math.max(ex, ey) && ez < 0.35 * f.length && ex > 0.3 * f.H) {
      out.add(name);
    }
  }
  return out;
}

/** Classify every triangle of every part. Returns one class code per triangle. */
export function classifyParts(parts: Part[], f: SideFrame, profile?: AircraftProfile): Uint8Array[] {
  const engines = engineNodes(parts, f);
  return parts.map((p) => {
    const named = classByName(p.nodeName, profile) ?? classByName(p.material.name, profile) ?? (engines.has(p.nodeName) ? 'engine' : undefined);
    const isDoorName = /door/i.test(p.nodeName);
    const n = p.indices.length / 3;
    const out = new Uint8Array(n);
    const pos = p.positions, nrm = p.normals, idx = p.indices;
    for (let t = 0; t < n; t++) {
      const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
      const x = (pos[a] + pos[b] + pos[c]) / 3;
      const y = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3;
      const z = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
      const nx = (nrm[a] + nrm[b] + nrm[c]) / 3;
      const ny = (nrm[a + 1] + nrm[b + 1] + nrm[c + 1]) / 3;
      const s = f.zNose - z, d = Math.abs(x);
      let cls: PartClass = named ?? geometric(f, s, y, d, ny);
      if ((cls === 'gear' || cls === 'other' || isDoorName) && s < 0.3 * f.length && y < keelAt(f, s) - 0.03 * f.H && Math.abs(nx) > 0.6 && d < f.hw0) {
        cls = 'noseDoor';
      }
      out[t] = CLS[cls];
    }
    return out;
  });
}

function geometric(f: SideFrame, s: number, y: number, d: number, ny: number): PartClass {
  const H = f.H;
  if (s > -0.01 * f.length && s < 1.01 * f.length && d <= halfWidthAt(f, s) * 1.12 + 0.02 * H && y >= keelAt(f, s) - 0.12 * H && y <= crownAt(f, s) + 0.03 * H) {
    return 'fuselage';
  }
  if (d < 0.6 * f.hw0 && y > crownAt(f, s) && s > 0.45 * f.length) return 'fin';
  if (d > 0.9 * f.semispan && Math.abs(ny) < 0.55) return 'wingtip';
  if (d > halfWidthAt(f, s)) return 'wing';
  return 'other';
}

// ---------------------------------------------------------------- sheets

export interface Sheet {
  /** Texture file name (as referenced), used as the export file name. */
  name: string;
  key: string;
  path?: string;
  tris: number;
  uv: Float32Array; // 6 per triangle
  pos: Float32Array; // 9 per triangle
  nrm: Float32Array; // 9 per triangle
  cls: Uint8Array;
  /** Triangle reaches beyond 0.9 fuselage heights laterally. */
  far: Uint8Array;
  /** World-area histogram of classes. */
  hist: Record<PartClass, number>;
  dominant: PartClass;
  /** User / profile override. */
  override?: PartClass | 'skip';
}

export function isAlbedo(name: string): boolean {
  return /_ALBD/i.test(name) && /\.dds$/i.test(name);
}

export function buildSheets(parts: Part[], classes: Uint8Array[], f: SideFrame, profile?: AircraftProfile): Sheet[] {
  const anyAlbd = parts.some((p) => p.texture && isAlbedo(p.texture));
  const groups = new Map<string, number[]>();
  parts.forEach((p, i) => {
    if (!p.texture || !p.uvs) return;
    if (anyAlbd ? !isAlbedo(p.texture) : !/\.dds$/i.test(p.texture)) return;
    const k = basename(p.texture).toLowerCase();
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });
  const sheets: Sheet[] = [];
  for (const [key, ids] of groups) {
    let tris = 0;
    for (const i of ids) tris += parts[i].indices.length / 3;
    const uv = new Float32Array(tris * 6), pos = new Float32Array(tris * 9), nrm = new Float32Array(tris * 9);
    const cls = new Uint8Array(tris), far = new Uint8Array(tris);
    const hist = Object.fromEntries(PART_CLASSES.map((c) => [c, 0])) as Record<PartClass, number>;
    let t = 0;
    let path: string | undefined;
    for (const i of ids) {
      const p = parts[i];
      path ??= p.texturePath;
      const ix = p.indices;
      for (let k = 0; k < ix.length; k += 3, t++) {
        let maxD = 0;
        for (let v = 0; v < 3; v++) {
          const vi = ix[k + v];
          uv[t * 6 + v * 2] = p.uvs![vi * 2];
          uv[t * 6 + v * 2 + 1] = p.uvs![vi * 2 + 1];
          for (let c = 0; c < 3; c++) {
            pos[t * 9 + v * 3 + c] = p.positions[vi * 3 + c];
            nrm[t * 9 + v * 3 + c] = p.normals[vi * 3 + c];
          }
          maxD = Math.max(maxD, Math.abs(p.positions[vi * 3]));
        }
        cls[t] = classes[i][k / 3];
        far[t] = maxD > 0.9 * f.H ? 1 : 0;
        const o = t * 9;
        const ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2];
        const bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2];
        hist[PART_CLASSES[cls[t]]] += 0.5 * Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
      }
    }
    const name = basename(parts[ids[0]].texture!);
    let dominant: PartClass = 'other';
    for (const c of PART_CLASSES) if (hist[c] > hist[dominant]) dominant = c;
    const prof = Object.entries(profile?.sheetClasses ?? {}).find(([k]) => k.toLowerCase() === key)?.[1];
    sheets.push({ name, key, path, tris, uv, pos, nrm, cls, far, hist, dominant, override: prof });
  }
  return sheets.sort((a, b) => a.name.localeCompare(b.name));
}

/** Sheets that get livery paint (and are therefore exported). */
export function paintableSheet(s: Sheet): boolean {
  if (s.override === 'skip') return false;
  const c = s.override ?? s.dominant;
  return !!s.path && ((c !== 'gear' && c !== 'other') || (!s.override && s.hist.noseDoor > 0));
}
