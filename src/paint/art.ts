// Design art in side-view space. Everything on the fuselage and fin is drawn
// once into a "straightened" side view (s metres aft of the nose, v = Y * H),
// then every texel samples it by its projected position. That keeps stripes
// continuous across sheet seams, tapers and onto the fin.

import { createCanvas, type ArtImage, type Ctx2D } from './canvas';
import { contrastText, hexToRgb, type Design, type LogoLayer, type TitleFont } from './design';
import { getLogo } from './logos';
import type { SideFrame } from './frame';
import type { AircraftProfile } from '../msfs/profile';

type Pt = [number, number];

export interface DoorBox {
  sMin: number;
  sMax: number;
  yMin: number;
  yMax: number;
}

export interface ArtSet {
  left: ArtImage;
  right: ArtImage;
  /** Text-only overlay on top of the fuselage (u = s, v = x). */
  top: ArtImage | null;
  /** Text-only overlays for the nose gear doors (u = s, v = world y). */
  doors: { left?: ArtImage; right?: ArtImage };
}

export interface Placement {
  L: number;
  Y: number;
  height: number;
}

export function placements(profile?: AircraftProfile): { reg: Placement; titles: Placement } {
  return {
    reg: profile?.registration ?? { L: 0.72, Y: 0.79, height: 0.11 },
    titles: profile?.titles ?? { L: 0.3, Y: 0.79, height: 0.15 },
  };
}

function cubic(p: Pt[], t: number): Pt {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
}

/** Polygon of a band of varying thickness along a cubic Bézier, offset along the curve normal. */
export function bandPolygon(ctrl: Pt[], thickness: (t: number) => number, steps = 64): Pt[] {
  const upper: Pt[] = [], lower: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = cubic(ctrl, t);
    const q = cubic(ctrl, Math.min(1, t + 1e-3));
    const r = cubic(ctrl, Math.max(0, t - 1e-3));
    let tx = q[0] - r[0], ty = q[1] - r[1];
    const l = Math.hypot(tx, ty) || 1;
    tx /= l;
    ty /= l;
    const h = thickness(t) / 2;
    upper.push([p[0] - ty * h, p[1] + tx * h]);
    lower.push([p[0] + ty * h, p[1] - tx * h]);
  }
  return [...upper, ...lower.reverse()];
}

/** Fuselage swoosh: a cubic Bézier in true proportions, optionally rising up the fin and out through its trailing edge. */
export function swooshPolygon(f: SideFrame, sw: Design['swoosh']): Pt[] {
  if (sw.style === 'none') return [];
  const len = f.length, H = f.H;
  const p0: Pt = [sw.start * len, sw.height * H];
  let p3: Pt;
  if (sw.continueFin && f.fin) {
    const fh = f.fin.vTop - H;
    const frac = 0.85;
    const te = f.fin.teRoot + (f.fin.teTop - f.fin.teRoot) * frac;
    const chord = f.fin.teTop - f.fin.leTop;
    p3 = [te + 0.35 * chord, H + frac * fh];
  } else p3 = [1.04 * len, (sw.height + sw.rise) * H];
  const ds = p3[0] - p0[0], dv = p3[1] - p0[1];
  const T = sw.thickness * H;
  let ctrl: Pt[];
  let thick: (t: number) => number;
  switch (sw.style) {
    case 'sweep':
      ctrl = [p0, [p0[0] + 0.55 * ds, p0[1] + 0.02 * dv], [p0[0] + 0.85 * ds, p0[1] + (0.15 + 0.5 * sw.rise) * dv * 0.6], p3];
      thick = (t) => T * Math.pow(Math.min(1, t * 1.6), 0.7);
      break;
    case 'band':
      ctrl = [p0, [p0[0] + 0.4 * ds, p0[1] + 0.1 * dv], [p0[0] + 0.75 * ds, p0[1] + (0.3 + 0.3 * sw.rise) * dv], p3];
      thick = () => T;
      break;
    default: // wave
      ctrl = [p0, [p0[0] + 0.33 * ds, p0[1] - 0.6 * sw.rise * H], [p0[0] + 0.66 * ds, p3[1] + 0.6 * sw.rise * H], p3];
      thick = () => T;
  }
  return bandPolygon(ctrl, thick);
}

export function finPolygon(f: SideFrame, fin: Design['fin']): Pt[] {
  if (!f.fin || fin.design === 'none') return [];
  const H = f.H, top = f.fin.vTop, fh = top - H;
  const chord = f.fin.teRoot - f.fin.leRoot;
  const lo = H - 0.05 * fh, hi = top + 0.1 * fh;
  const leAt = (v: number) => f.fin!.leRoot + (f.fin!.leTop - f.fin!.leRoot) * ((v - H) / fh);
  const teAt = (v: number) => f.fin!.teRoot + (f.fin!.teTop - f.fin!.teRoot) * ((v - H) / fh);
  const vA = H + fin.position * fh;
  const s0 = f.fin.leRoot - chord, s1 = Math.max(f.fin.teRoot, f.fin.teTop) + chord;
  switch (fin.design) {
    case 'split': {
      const tilt = fin.size * fh;
      return [[s0, vA - tilt], [s1, vA + tilt], [s1, hi], [s0, hi]];
    }
    case 'stripe': {
      const t = (fin.size * fh) / 2;
      return [[s0, vA - t], [s1, vA - t], [s1, vA + t], [s0, vA + t]];
    }
    case 'diagonal': {
      const w = (fin.size * chord) / 2;
      const at = (v: number) => leAt(v) + (teAt(v) - leAt(v)) * fin.position;
      return [[at(lo) - w, lo], [at(lo) + w, lo], [at(hi) + w, hi], [at(hi) - w, hi]];
    }
    case 'swoosh': {
      const p0: Pt = [f.fin.leRoot - 0.1 * chord, H + 0.05 * fh];
      const p3: Pt = [teAt(H + fin.position * fh) + 0.5 * chord, H + fin.position * fh + 0.25 * fh];
      return bandPolygon([p0, [p0[0] + 0.5 * chord, p0[1]], [p3[0] - 0.4 * chord, p3[1] - 0.25 * fh], p3], (t) => fin.size * fh * (0.3 + 0.7 * t));
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------- drawing

function fillPoly(ctx: Ctx2D, pts: Pt[], color: string): void {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

const FONTS: Record<TitleFont, (px: number) => string> = {
  modern: (px) => `900 ${px}px "Arial Black", "Helvetica Neue", Arial, sans-serif`,
  classic: (px) => `700 ${px}px Georgia, "Times New Roman", Times, serif`,
  italic: (px) => `italic 800 ${px}px "Helvetica Neue", Arial, sans-serif`,
};

/** Draw text centred at pixel (cx, cy), at most maxW px wide, mirrored for the right side. */
function drawText(ctx: Ctx2D, text: string, cx: number, cy: number, hPx: number, maxW: number, color: string, mirror: boolean, font: TitleFont = 'modern'): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(cx, cy);
  if (mirror) ctx.scale(-1, 1);
  ctx.font = FONTS[font](Math.round(hPx));
  const w = ctx.measureText(text).width;
  const sx = w > maxW ? maxW / w : 1;
  ctx.scale(sx, 1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function regionColor(ctx: Ctx2D, x: number, y: number, w: number, h: number): string {
  const W = ctx.canvas.width, Hh = ctx.canvas.height;
  const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
  const ww = Math.max(1, Math.min(W - x0, Math.round(w))), hh = Math.max(1, Math.min(Hh - y0, Math.round(h)));
  const d = ctx.getImageData(x0, y0, ww, hh).data;
  let r = 0, g = 0, b = 0;
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
  }
  return contrastText(r / n, g / n, b / n);
}

export function registrationSuffix(reg: string): string {
  const alnum = reg.replace(/[^A-Za-z0-9]/g, '');
  return alnum.slice(-2);
}

/** Centre (s, v) and height (m) of a logo in side-view art space, or null if it can't be placed. */
export function logoPlacement(f: SideFrame, logo: LogoLayer): { s: number; v: number; height: number } | null {
  const len = f.length, H = f.H;
  switch (logo.placement) {
    case 'fin': {
      if (!f.fin) return null;
      const fh = f.fin.vTop - H;
      const t = Math.min(1, Math.max(0, 0.5 + logo.dy));
      const le = f.fin.leRoot + (f.fin.leTop - f.fin.leRoot) * t;
      const te = f.fin.teRoot + (f.fin.teTop - f.fin.teRoot) * t;
      return { s: le + (te - le) * (0.5 + logo.dx), v: H + t * fh, height: logo.size * fh };
    }
    case 'fuselage-fwd':
      return { s: (0.2 + logo.dx) * len, v: (0.72 + logo.dy) * H, height: logo.size * H };
    case 'fuselage-aft':
      return { s: (0.72 + logo.dx) * len, v: (0.6 + logo.dy) * H, height: logo.size * H };
    case 'nose':
      return { s: (0.07 + logo.dx) * len, v: (0.62 + logo.dy) * H, height: logo.size * H };
    default:
      return null;
  }
}

function sideArt(f: SideFrame, d: Design, profile: AircraftProfile | undefined, widthPx: number, mirror: boolean): ArtImage {
  const len = f.length, H = f.H;
  const u0 = -0.03 * len, u1 = 1.06 * len;
  const v0 = -0.4 * H, v1 = f.vMax;
  const ppm = widthPx / (u1 - u0);
  const { canvas, ctx } = createCanvas(widthPx, (v1 - v0) * ppm);
  ctx.setTransform(ppm, 0, 0, -ppm, -u0 * ppm, v1 * ppm);
  const finBase = H * 1.01;

  // Fuselage base and belly.
  ctx.fillStyle = d.fuselage.base;
  ctx.fillRect(u0, v0, u1 - u0, v1 - v0);
  if (d.fuselage.belly.on) {
    ctx.fillStyle = d.fuselage.belly.hex;
    ctx.fillRect(u0, v0, u1 - u0, d.fuselage.bellyLine * H - v0);
  }

  // Cheatlines (fuselage only).
  ctx.save();
  ctx.beginPath();
  ctx.rect(u0, v0, u1 - u0, finBase - v0);
  ctx.clip();
  const c = d.cheatline, t = c.thickness * H, h = c.height * H, cs = 0.03 * len;
  const band = (lo: number, hi: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(cs, lo, u1 - cs, hi - lo);
  };
  if (c.style === 'single') band(h - t / 2, h + t / 2, c.color1);
  else if (c.style === 'double') {
    band(h + t / 2, h + 1.5 * t, c.color1);
    band(h - 1.5 * t, h - t / 2, c.color2);
  } else if (c.style === 'thickthin') {
    band(h, h + t, c.color1);
    band(h - 0.75 * t, h - 0.4 * t, c.color2);
  }
  ctx.restore();

  // Fin colour and fin design.
  if (f.fin) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(u0, finBase, u1 - u0, v1 - finBase);
    ctx.clip();
    ctx.fillStyle = d.fin.color;
    ctx.fillRect(u0, finBase, u1 - u0, v1 - finBase);
    fillPoly(ctx, finPolygon(f, d.fin), d.fin.accent);
    ctx.restore();
  }

  // Swoosh, rising onto the fin if requested.
  ctx.save();
  if (!d.swoosh.continueFin) {
    ctx.beginPath();
    ctx.rect(u0, v0, u1 - u0, finBase - v0);
    ctx.clip();
  }
  fillPoly(ctx, swooshPolygon(f, d.swoosh), d.swoosh.color);
  ctx.restore();

  // Logos and text, in pixel space.
  const pl = placements(profile);
  const toPx = (s: number, v: number): Pt => [(s - u0) * ppm, (v1 - v) * ppm];
  for (const logo of d.logos) {
    const place = logoPlacement(f, logo);
    const img = getLogo(logo.id);
    if (!logo.enabled || !place || !img) continue;
    const [cx, cy] = toPx(place.s, place.v);
    const hPx = place.height * ppm, wPx = (hPx * img.w) / img.h;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(cx, cy);
    // The right-side canvas is seen mirrored: flip lettering back so it reads
    // normally; leave directional emblems so they face forward on both sides.
    if (mirror && !logo.mirrorRight) ctx.scale(-1, 1);
    ctx.drawImage(img.canvas, -wPx / 2, -hPx / 2, wPx, hPx);
    ctx.restore();
  }
  if (d.text.titles.trim()) {
    const [cx, cy] = toPx(pl.titles.L * len, pl.titles.Y * H);
    drawText(ctx, d.text.titles.trim(), cx, cy, pl.titles.height * H * ppm, 0.4 * len * ppm, d.text.titlesColor, mirror, d.text.titlesFont);
  }
  if (d.text.registration.trim()) {
    const reg = d.text.registration.trim().toUpperCase();
    const hPx = pl.reg.height * H * ppm;
    const [cx, cy] = toPx(pl.reg.L * len, pl.reg.Y * H);
    const wPx = Math.min(0.16 * len * ppm, hPx * 0.75 * reg.length);
    const col = regionColor(ctx, cx - wPx / 2, cy - hPx / 2, wPx, hPx);
    drawText(ctx, reg, cx, cy, hPx, 0.16 * len * ppm, col, mirror);
  }
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return { w: canvas.width, h: canvas.height, data, ppm, u0, v0, v1, flipV: true };
}

function topArt(f: SideFrame, d: Design, crownColor: string, widthPx: number): ArtImage | null {
  if (!d.text.regTop || !d.text.registration.trim()) return null;
  const len = f.length;
  const u0 = 0, u1 = len, v0 = -1.3 * f.hw0, v1 = 1.3 * f.hw0;
  const ppm = widthPx / (u1 - u0);
  const { canvas, ctx } = createCanvas(widthPx, (v1 - v0) * ppm);
  const reg = d.text.registration.trim().toUpperCase();
  const [r, g, b] = hexToRgb(crownColor);
  drawText(ctx, reg, 0.33 * len * ppm, (0 - v0) * ppm, 1.1 * f.hw0 * ppm, 0.3 * len * ppm, contrastText(r, g, b), false);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return { w: canvas.width, h: canvas.height, data, ppm, u0, v0, v1, flipV: false };
}

function doorArt(box: DoorBox, letters: string, under: string, mirror: boolean): ArtImage {
  const w = box.sMax - box.sMin, h = box.yMax - box.yMin;
  const ppm = 256 / Math.max(w, h, 1e-3);
  const { canvas, ctx } = createCanvas(w * ppm + 2, h * ppm + 2);
  const [r, g, b] = hexToRgb(under);
  drawText(ctx, letters, canvas.width / 2, canvas.height / 2, Math.min(h * ppm * 0.6, w * ppm * 0.5), w * ppm * 0.8, contrastText(r, g, b), mirror);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return { w: canvas.width, h: canvas.height, data, ppm, u0: box.sMin, v0: box.yMin, v1: box.yMax, flipV: true };
}

export function buildArt(
  f: SideFrame,
  d: Design,
  profile: AircraftProfile | undefined,
  doors: { left?: DoorBox; right?: DoorBox },
  widthPx: number,
): ArtSet {
  const left = sideArt(f, d, profile, widthPx, false);
  const right = sideArt(f, d, profile, widthPx, true);
  const under = d.fuselage.belly.on ? d.fuselage.belly.hex : d.fuselage.base;
  const letters = registrationSuffix(d.text.registration.toUpperCase());
  return {
    left,
    right,
    top: topArt(f, d, d.fuselage.base, widthPx),
    doors: letters
      ? {
          left: doors.left ? doorArt(doors.left, letters, under, false) : undefined,
          right: doors.right ? doorArt(doors.right, letters, under, true) : undefined,
        }
      : {},
  };
}
