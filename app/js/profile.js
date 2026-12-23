// Draws an approximate side view of the A320 from the sheets: the fuselage strips wrapped round
// the fuselage, the fin, the engine nacelle and the pylon. Positions in metres along the aircraft.

const LEN = 37.57;          // fuselage length
const FH = 4.14;            // fuselage height
const FIN_H = 5.9;          // fin height above the fuselage
const KIT = 4096;

import { pushPull } from './convert.js';

// fuselage outline, in fractions of the length (x) and of the height from the top (y)
function topLine(x) {
  if (x < 0.105) { const t = (0.105 - x) / 0.105; return 0.56 - 0.56 * Math.sqrt(Math.max(0, 1 - t * t)); }
  if (x > 0.82) return Math.pow((x - 0.82) / 0.18, 1.7) * 0.36;
  return 0;
}
function bottomLine(x) {
  if (x < 0.12) { const t = (0.12 - x) / 0.12; return 0.56 + 0.44 * Math.sqrt(Math.max(0, 1 - t * t)); }
  if (x > 0.68) return 1 - Math.pow((x - 0.68) / 0.32, 1.35) * 0.42;
  return 1;
}

function pixelsOf(img, w, h, nearest = false) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = !nearest;
  ctx.drawImage(img, 0, 0, w, h);
  return { w, h, d: ctx.getImageData(0, 0, w, h).data };
}

// The sheet as the side view needs it: areas the 3D model hides (under the wing root fairing,
// the stabiliser, the pylon) and unused areas are filled from the paint around them, so they
// don't show as template grey; unused areas can be made see-through (for the fin's edges).
const surfaces = new WeakMap();
function surfaceOf(img, zones, size, clearUnused) {
  let byKey = surfaces.get(img);
  if (!byKey) surfaces.set(img, (byKey = new Map()));
  const key = size + (zones ? 'z' : '') + (clearUnused ? 'c' : '');
  if (byKey.has(key)) return byKey.get(key);
  const P = pixelsOf(img, size, size);
  if (zones) {
    const Z = pixelsOf(zones, size, size, true).d;
    const n = size * size, col = new Float32Array(n * 3), wt = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const z = Z[i * 4] & 3;
      if (z !== 1 && z !== 2) continue;
      wt[i] = 1;
      col[i * 3] = P.d[i * 4]; col[i * 3 + 1] = P.d[i * 4 + 1]; col[i * 3 + 2] = P.d[i * 4 + 2];
    }
    pushPull(col, wt, size, size);
    for (let i = 0; i < n; i++) {
      if (wt[i]) continue;
      P.d[i * 4] = col[i * 3]; P.d[i * 4 + 1] = col[i * 3 + 1]; P.d[i * 4 + 2] = col[i * 3 + 2];
      if (clearUnused && (Z[i * 4] & 3) === 0) P.d[i * 4 + 3] = 0;
    }
    P.z = Z;
  }
  byKey.set(key, P);
  return P;
}

// mean paint colour of a kit rectangle (paint and keep-clear zones only)
function meanPaint(P, zones, rect, size) {
  const Z = zones ? pixelsOf(zones, size, size, true).d : null;
  const k = size / KIT;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.floor(rect.y * k); y < (rect.y + rect.h) * k; y++) for (let x = Math.floor(rect.x * k); x < (rect.x + rect.w) * k; x++) {
    const i = (y * size + x) * 4;
    if (Z && ((Z[i] & 3) === 0 || (Z[i] & 3) === 3)) continue;
    r += P.d[i]; g += P.d[i + 1]; b += P.d[i + 2]; n++;
  }
  return n ? [r / n, g / n, b / n] : [200, 204, 208];
}

/**
 * canvas: target; images: { a320_fuselage, a320_tail, a320_engines_* } (HTMLImageElement or ImageBitmap,
 * square, any size); side: 'left' | 'right'; engine: sheet id.
 */
export function drawProfile(canvas, images, { side = 'left', engine = 'a320_engines_cfm', dark = false, zones = {} } = {}) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, W, H);
  const margin = W * 0.04;
  const s = (W - 2 * margin) / LEN;                 // px per metre
  const fuseTop = H * 0.06 + FIN_H * s;             // y of the fuselage top line
  const fh = FH * s;
  const flip = side === 'right';
  const X = (m) => (flip ? W - margin - m * s : margin + m * s); // metres from the nose -> px

  // ground shadow
  ctx.save();
  ctx.fillStyle = dark ? 'rgba(0,0,0,.35)' : 'rgba(10,40,45,.16)';
  ctx.beginPath();
  ctx.ellipse(W / 2, fuseTop + fh + 2.6 * s, LEN * s * 0.46, 0.35 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const out = ctx.getImageData(0, 0, W, H);
  const o = out.data;
  const put = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    const t = a / 255;
    o[i] = r * t + o[i] * (1 - t); o[i + 1] = g * t + o[i + 1] * (1 - t); o[i + 2] = b * t + o[i + 2] * (1 - t); o[i + 3] = Math.max(o[i + 3], a);
  };

  // ---- fin (behind the fuselage)
  const tail = images.a320_tail;
  if (tail) {
    const T = surfaceOf(tail, zones.a320_tail, 1024, true);
    const k = 1024 / KIT;
    const mpp = FIN_H / (1895 - 442);               // metres per kit pixel on the fin
    const rootTE = 36.05;                            // metres from the nose
    const x0m = rootTE + (59 - 1786) * mpp, x1m = rootTE + (2047 - 1786) * mpp;
    const px0 = Math.floor(Math.min(X(x0m), X(x1m))), px1 = Math.ceil(Math.max(X(x0m), X(x1m)));
    const rootY = fuseTop + topLine(0.9) * fh + 0.08 * fh;
    const top = rootY - FIN_H * s;
    for (let py = Math.floor(top); py < rootY; py++) {
      const ky = 442 + ((py - top) / (rootY - top)) * (1895 - 442);
      for (let px = px0; px <= px1; px++) {
        const m = flip ? (W - margin - px) / s : (px - margin) / s;
        let kx = 1786 + (m - rootTE) / mpp;          // left-fin kit x
        if (kx < 0 || kx >= 2048) continue;
        if (flip) kx = 4095 - kx;                    // the right fin is the mirror image
        const i = (Math.floor(ky * k) * 1024 + Math.floor(kx * k)) * 4;
        const r = T.d[i], g = T.d[i + 1], b = T.d[i + 2];
        if (!zones.a320_tail && Math.abs(r - 206) < 4 && Math.abs(g - 211) < 4 && Math.abs(b - 217) < 4) continue; // not used
        if (T.d[i + 3] < 128) continue;
        const shade = 0.93 + 0.07 * (1 - (py - top) / (rootY - top));
        put(px, py, r * shade, g * shade, b * shade);
      }
    }
  }

  // colour of the horizontal stabiliser (top surface, from the tail sheet)
  const htp = tail ? meanPaint(surfaceOf(tail, null, 1024, false), zones.a320_tail, { x: 920, y: 2080, w: 2240, h: 1000 }, 1024) : [236, 238, 240];
  // where the stabiliser root meets the fuselage (kit px, left rear strip and right rear strip)
  const ROOTS = [[2872, 1220, 3700, 1512], [388, 3072, 1220, 3352]];

  // ---- fuselage
  const fus = images.a320_fuselage;
  if (fus) {
    const F = surfaceOf(fus, zones.a320_fuselage, 2048, false);
    const k = 2048 / KIT;
    const stripH = 921.6;
    for (let px = Math.floor(X(0)), end = Math.ceil(X(LEN)); flip ? px >= end : px <= end; flip ? px-- : px++) {
      const m = flip ? (W - margin - px) / s : (px - margin) / s;
      const u = m / LEN;
      if (u < 0 || u > 1) continue;
      const yt = fuseTop + topLine(u) * fh, yb = fuseTop + bottomLine(u) * fh;
      // which strip: left side 1 (front) + 2 (rear), nose at the left; right side 3 + 4, nose at the right
      let sx, sy0;
      if (!flip) { if (u < 0.5) { sx = u * 2 * KIT; sy0 = 0; } else { sx = (u - 0.5) * 2 * KIT; sy0 = stripH; } }
      else { if (u < 0.5) { sx = KIT - u * 2 * KIT; sy0 = 2 * stripH; } else { sx = KIT - (u - 0.5) * 2 * KIT; sy0 = 3 * stripH; } }
      sx = Math.min(KIT - 1, Math.max(0, sx));
      for (let py = Math.floor(yt); py <= Math.ceil(yb); py++) {
        const t = Math.min(1, Math.max(0, (py + 0.5 - yt) / (yb - yt)));
        const v = Math.acos(1 - 2 * t) / Math.PI;    // crown 0 .. keel 1, as seen from the side
        const ky = sy0 + v * (stripH - 1);
        const i = (Math.floor(ky * k) * 2048 + Math.floor(sx * k)) * 4;
        const light = 0.74 + 0.26 * Math.sin(Math.PI * Math.min(1, v * 1.15)) + (v < 0.3 ? 0.04 : 0);
        let a = 255;
        if (py < yt) a = 255 * (1 - (yt - py));
        if (py > yb) a = 255 * (1 - (py - yb));
        if (a <= 0) continue;
        if (F.z && (F.z[i] & 3) >= 2 && ROOTS.some(([x0, y0, x1, y1]) => sx >= x0 && sx <= x1 && ky >= y0 && ky <= y1)) {
          // the stabiliser root covers this from the side
          const sh = v < 0.48 ? 1.02 : 0.86;
          put(px, py, Math.min(255, htp[0] * sh), Math.min(255, htp[1] * sh), Math.min(255, htp[2] * sh), a);
          continue;
        }
        put(px, py, Math.min(255, F.d[i] * light), Math.min(255, F.d[i + 1] * light), Math.min(255, F.d[i + 2] * light), a);
      }
    }
  }

  // ---- horizontal stabiliser, seen edge-on (covers the stabiliser root drawn on the fuselage)
  if (fus || tail) {
    const pc = htp;
    const rootLE = 33.2, tipTE = 37.45;
    for (let m = rootLE; m <= tipTE; m += 0.5 / s) {
      const u = Math.min(1, m / LEN);
      const yt = fuseTop + topLine(u) * fh, yb = fuseTop + bottomLine(u) * fh;
      const yc = yt + 0.47 * (yb - yt) - (m - rootLE) * 0.1 * s;   // slight dihedral
      // thickness: a thin wedge, fuller at the root chord, tapering to the tip
      const span = Math.min(1, (m - rootLE) / (tipTE - rootLE));
      const th = (0.34 - 0.24 * span) * s * (m < rootLE + 0.6 ? (m - rootLE) / 0.6 : 1);
      const px = Math.round(X(m));
      for (let py = Math.floor(yc - th * 0.55); py <= Math.ceil(yc + th * 0.45); py++) {
        const shade = py < yc ? 1.04 : 0.82;
        put(px, py, Math.min(255, pc[0] * shade), Math.min(255, pc[1] * shade), Math.min(255, pc[2] * shade));
      }
    }
  }

  // ---- engine nacelle and pylon (in front of the fuselage)
  const eng = images[engine];
  if (eng) {
    const E = surfaceOf(eng, zones[engine], 1024, false);
    const k = 1024 / KIT;
    const len = 4.4, dia = 2.2, front = 10.1;
    const cy = fuseTop + fh + 0.35 * s;
    // pylon: a plain silhouette in the pylon's own paint (its unwrapped texture is no side view)
    const pyl = { x: 220, y: 3160, w: 1520, h: 400 };
    const pc = meanPaint(surfaceOf(eng, null, 1024, false), zones[engine], pyl, 1024);
    const plen = 4.2, ph = plen * (pyl.h / pyl.w) * 0.8;
    const pTop = cy - dia * s * 0.5 - ph * s * 0.55, pBot = pTop + ph * s;
    for (let mm = 0; mm < plen * s; mm++) {
      const xf = mm / (plen * s);
      const px = Math.round(X(front + 1.5 + mm / s));
      // leading edge slopes down to the nacelle; the trailing end tapers into the wing
      const yTop = pTop + (xf < 0.35 ? (1 - xf / 0.35) * ph * s * 0.55 : 0);
      const yBot = pBot - (xf > 0.8 ? ((xf - 0.8) / 0.2) * ph * s * 0.5 : 0);
      for (let py = Math.floor(yTop); py < yBot; py++) {
        const shade = 0.86 + 0.1 * (1 - (py - pTop) / (pBot - pTop));
        put(px, py, pc[0] * shade, pc[1] * shade, pc[2] * shade);
      }
    }
    // nacelle: the outer side is the top half of each engine strip (left engine: strip 1, inlet on the left)
    const rowTop = flip ? 1229 : 0, rowBot = rowTop + 614;
    const colStart = 128, colEnd = 3700;
    for (let mm = 0; mm < len * s; mm++) {
      const xn = mm / (len * s);
      const r = (dia / 2) * s * (xn < 0.06 ? 0.86 + 0.14 * (xn / 0.06) : xn > 0.72 ? 1 - 0.38 * ((xn - 0.72) / 0.28) : 1);
      const px = Math.round(X(front + mm / s));
      let kx = colStart + xn * (colEnd - colStart);
      if (flip) kx = KIT - 1 - kx;
      for (let py = Math.floor(cy - r); py <= Math.ceil(cy + r); py++) {
        const t = Math.min(1, Math.max(0, (py + 0.5 - (cy - r)) / (2 * r)));
        const v = Math.acos(1 - 2 * t) / Math.PI;
        const ky = rowTop + v * (rowBot - rowTop - 1);
        const i = (Math.floor(ky * k) * 1024 + Math.floor(kx * k)) * 4;
        const light = 0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, v * 1.1));
        put(px, py, Math.min(255, E.d[i] * light), Math.min(255, E.d[i + 1] * light), Math.min(255, E.d[i + 2] * light));
      }
    }
    // dark inlet lip
    ctx.putImageData(out, 0, 0);
    ctx.fillStyle = 'rgba(20,22,26,.85)';
    const ix = X(front);
    ctx.beginPath();
    ctx.ellipse(ix, cy, 0.16 * s, (dia / 2) * s * 0.84, 0, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.putImageData(out, 0, 0);
}
