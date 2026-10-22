import type { Part } from '../msfs/assemble';
import type { PartClass } from '../msfs/profile';
import { sampleArt } from './canvas';
import { CLS, type Sheet } from './classify';
import { hexToRgb, type Design, type OptColor } from './design';
import { halfWidthAt, worldY, type SideFrame } from './frame';
import { F_COVERED, F_FAR, type Surface } from './raster';
import type { ArtSet, DoorBox } from './art';

/** Bounding boxes (side view) of the nose gear door triangles on each side. */
export function doorBoxes(parts: Part[], classes: Uint8Array[], f: SideFrame): { left?: DoorBox; right?: DoorBox } {
  const out: { left?: DoorBox; right?: DoorBox } = {};
  parts.forEach((p, pi) => {
    const cls = classes[pi];
    for (let t = 0; t < cls.length; t++) {
      if (cls[t] !== CLS.noseDoor) continue;
      for (let v = 0; v < 3; v++) {
        const vi = p.indices[t * 3 + v] * 3;
        const x = p.positions[vi], y = p.positions[vi + 1], s = f.zNose - p.positions[vi + 2];
        const key = x >= 0 ? 'left' : 'right';
        const b = (out[key] ??= { sMin: Infinity, sMax: -Infinity, yMin: Infinity, yMax: -Infinity });
        b.sMin = Math.min(b.sMin, s);
        b.sMax = Math.max(b.sMax, s);
        b.yMin = Math.min(b.yMin, y);
        b.yMax = Math.max(b.yMax, y);
      }
    }
  });
  return out;
}

const rgb = (hex: string) => hexToRgb(hex);
const opt = (c: OptColor) => (c.on ? hexToRgb(c.hex) : null);

export interface PaintTarget {
  /** Full-sheet RGBA paint layer, white where unpainted. */
  layer: Uint8ClampedArray;
  /** Full-sheet coverage: 1 where a triangle covers the texel. */
  mask: Uint8Array;
}

export function newPaintTarget(w: number, h: number): PaintTarget {
  return { layer: new Uint8ClampedArray(w * h * 4).fill(255), mask: new Uint8Array(w * h) };
}

/** Paint one rasterised strip into the paint layer. */
export function paintSurface(S: Surface, sheet: Sheet, f: SideFrame, d: Design, art: ArtSet, target: PaintTarget): void {
  const dom: PartClass = sheet.override && sheet.override !== 'skip' ? sheet.override : sheet.dominant;
  // On fuselage/fin sheets, texels shared with far-out parts (e.g. flap-track fairings) stay unpainted.
  const dropFar = dom === 'fuselage' || dom === 'fin';
  const cowl = opt(d.engines.cowling), pylon = opt(d.engines.pylon);
  const upper = opt(d.wings.upper), lower = opt(d.wings.lower);
  const tip1 = rgb(d.wingtips.color), tip2 = rgb(d.wingtips.color2);
  const smp = new Float32Array(4), ov = new Float32Array(4);
  const { layer, mask } = target;
  for (let r = 0; r < S.rows; r++) {
    for (let x = 0; x < S.w; x++) {
      const i = r * S.w + x;
      const fl = S.flags[i];
      if (!(fl & F_COVERED)) continue;
      const o = ((S.y0 + r) * S.w + x) * 4;
      mask[(S.y0 + r) * S.w + x] = 1;
      if (dropFar && fl & F_FAR) continue;
      let col: ArrayLike<number> | null = null;
      const cls = S.cls[i];
      const s = S.s[i], Y = S.Y[i], X = S.x[i];
      const side = X >= 0 ? art.left : art.right;
      const fuselagePaint = () => {
        sampleArt(side, s, Y * f.H, smp);
        if (art.top && S.ny[i] > 76 && Y > 0.8) {
          sampleArt(art.top, s, X, ov);
          blend(smp, ov);
        }
        return smp;
      };
      switch (cls) {
        case CLS.fuselage:
        case CLS.fin:
          col = fuselagePaint();
          break;
        case CLS.noseDoor: {
          sampleArt(side, s, Math.max(Y, -0.3) * f.H, smp);
          const door = X >= 0 ? art.doors.left : art.doors.right;
          if (door) {
            sampleArt(door, s, worldY(f, s, Y), ov);
            blend(smp, ov);
          }
          col = smp;
          break;
        }
        case CLS.wing:
          if (Math.abs(X) < halfWidthAt(f, s)) col = fuselagePaint();
          else col = S.ny[i] >= 0 ? upper : lower;
          break;
        case CLS.wingtip:
          if (d.wingtips.mode === 'one') col = tip1;
          else if (d.wingtips.mode === 'two') col = worldY(f, s, Y) >= f.wingTipY ? tip1 : tip2;
          break;
        case CLS.engine:
          col = cowl;
          break;
        case CLS.pylon:
          col = pylon;
          break;
        default:
          col = null;
      }
      if (col) {
        layer[o] = col[0];
        layer[o + 1] = col[1];
        layer[o + 2] = col[2];
      } else {
        layer[o] = layer[o + 1] = layer[o + 2] = 255;
      }
    }
  }
}

function blend(dst: Float32Array, src: Float32Array): void {
  const a = src[3] / 255;
  if (a <= 0) return;
  for (let c = 0; c < 3; c++) dst[c] = dst[c] * (1 - a) + src[c] * a;
}
