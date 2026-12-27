// Draws a side view of the A320 from the livery's sheets. The fuselage strips are wrapped round
// an A320 silhouette, the fin, sharklet and nacelle carry their own sheets' artwork, and the parts
// the 3D model adds itself (windows, belly fairing, gear, exhausts) are drawn in.
// Lengths are in metres: x aft from the nose tip, z up from the fuselage's keel line.

import { pushPull, connectedComponents } from './convert.js';

const KIT = 4096;
const LEN = 37.57;                 // fuselage length
// The tail sheet's fin (kit px) placed on Airbus's fin: its root row (1895) on the crown at 4.03 m,
// its tip row (442) at 9.84 m, its leading and trailing edges within 0.1 m of the drawing's.
const FIN = { x0: 28.101, sx: 0.00415, sz: 0.0040, rootRow: 1895 };
const FIN_ROOT_Z = 4.028;
const FIN_H = 9.84 - FIN_ROOT_Z;
const GROUND = -1.73;              // the ground, below the keel (Airbus: keel 1.73 m up at MRW)

// ------------------------------------------------------------------ outline

// monotone cubic through points [[x, z], ...]
function curve(pts) {
  const n = pts.length, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (!d[i]) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const hx = xs[i + 1] - xs[i], t = (x - xs[i]) / hx, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * hx * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * hx * m[i + 1];
  };
}

// crown and keel, traced from Airbus's side view (Aircraft Characteristics, figure 2-2-0): a low,
// round nose with the crown sweeping down to it, steepest over the windscreen; a level crown that
// runs on under the fin; and the tail cone, whose underside sweeps up from 26 m to the APU exhaust,
// cut off upright at 37.57 m
const TOP = curve([[0, 1.345], [0.03, 1.5], [0.07, 1.59], [0.15, 1.736], [0.29, 1.884], [0.44, 2.0], [0.59, 2.109],
  [0.74, 2.198], [0.88, 2.276], [1.03, 2.345], [1.18, 2.404], [1.32, 2.472], [1.47, 2.61], [1.62, 2.757], [1.77, 2.914],
  [1.91, 3.051], [2.06, 3.179], [2.21, 3.277], [2.35, 3.365], [2.5, 3.434], [2.8, 3.561], [3.09, 3.669], [3.38, 3.767],
  [3.68, 3.855], [3.97, 3.924], [4.27, 3.983], [4.56, 4.032], [4.86, 4.071], [5.15, 4.101], [5.44, 4.12], [5.74, 4.13],
  [6.6, 4.14], [28, 4.14], [30, 4.1], [32, 4.04], [34, 3.96], [35, 3.9], [35.9, 3.82], [36.35, 3.76], [37, 3.67],
  [37.3, 3.61], [37.45, 3.55], [37.57, 3.47]]);
const BOT = curve([[0, 1.345], [0.03, 1.19], [0.07, 1.1], [0.15, 0.952], [0.29, 0.804], [0.44, 0.706], [0.59, 0.628],
  [0.74, 0.559], [0.88, 0.5], [1.03, 0.451], [1.18, 0.402], [1.32, 0.353], [1.62, 0.275], [1.91, 0.206], [2.21, 0.147],
  [2.5, 0.108], [2.8, 0.069], [3.09, 0.039], [3.38, 0.02], [3.68, 0.003], [4, 0], [23, 0],
  [24, 0.06], [25, 0.11], [26, 0.16], [27, 0.27], [28, 0.43], [29, 0.64], [30, 0.86], [32, 1.285], [34, 1.88], [36, 2.37],
  [37, 2.74], [37.3, 2.8], [37.45, 2.9], [37.57, 2.95]]);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// the belly fairing bulges below the keel around the wing box
const FAIRING = (x) => 0.1 * smooth(10.6, 12.6, x) * (1 - smooth(19.6, 21.8, x));

// Where NVAN's fuselage sheet shows at each point of the side view, measured on NVAN's own model
// (remap/nvan-a320/side-view.png, made by tools/remap/side_view_table.py): every 5 cm aft of the nose
// tip and every 2.5 cm up from 4.2 m above the keel line, for the left side (rows 0-174) and the
// right (175-349). Paint that runs level on the aircraft runs level here, nose and tail cone included.
const WRAP = { ni: 752, nj: 175, dx: 0.05, dz: 0.025, ztop: 4.2 };
const wraps = new WeakMap();
function wrapOf(img) {
  if (!img) return null;
  if (wraps.has(img)) return wraps.get(img);
  const { d } = pixelsOf(img, WRAP.ni, WRAP.nj * 2, true);
  const n = WRAP.ni * WRAP.nj * 2, x = new Float32Array(n), y = new Float32Array(n), ok = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const R = d[i * 4], G = d[i * 4 + 1], B = d[i * 4 + 2];
    x[i] = (R << 4) | (G >> 4); y[i] = ((G & 15) << 8) | B; ok[i] = d[i * 4 + 3] > 127 ? 1 : 0;
  }
  const w = { x, y, ok };
  wraps.set(img, w);
  return w;
}
// sheet position (4096 px) at m metres from the nose and z above the keel, on one side; null off it.
// Between table points it blends, except across a seam of the sheet, where it takes the nearest.
function wrapAt(w, right, m, z, out) {
  const fi = Math.min(WRAP.ni - 1.001, Math.max(0, m / WRAP.dx));
  const fj = Math.min(WRAP.nj - 1.001, Math.max(0, (WRAP.ztop - z) / WRAP.dz));
  const i0 = fi | 0, j0 = fj | 0, a = fi - i0, b = fj - j0, base = right ? WRAP.ni * WRAP.nj : 0;
  const k = [base + j0 * WRAP.ni + i0, base + j0 * WRAP.ni + i0 + 1, base + (j0 + 1) * WRAP.ni + i0, base + (j0 + 1) * WRAP.ni + i0 + 1];
  const wt = [(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b];
  let best = 0, sw = 0, sx = 0, sy = 0, lo = 1e9, hi = -1e9, loy = 1e9, hiy = -1e9;
  for (let q = 0; q < 4; q++) {
    if (!w.ok[k[q]]) continue;
    if (wt[q] > wt[best] || !w.ok[k[best]]) best = q;
    sw += wt[q]; sx += w.x[k[q]] * wt[q]; sy += w.y[k[q]] * wt[q];
    lo = Math.min(lo, w.x[k[q]]); hi = Math.max(hi, w.x[k[q]]); loy = Math.min(loy, w.y[k[q]]); hiy = Math.max(hiy, w.y[k[q]]);
  }
  if (!sw) return null;
  if (hi - lo > 40 || hiy - loy > 40) { out[0] = w.x[k[best]]; out[1] = w.y[k[best]]; }
  else { out[0] = sx / sw; out[1] = sy / sw; }
  return out;
}

// Wing, engines and undercarriage follow Airbus's side views (Aircraft Characteristics, figures
// 2-2-0 for the A320-200 with sharklets and for the A320neo) and its ground clearances (2-3-0).

// wing: low, swept, with dihedral; y is the distance out from the fuselage centreline. Seen from
// the side its leading edge comes out of the fairing 1.3 m above the keel and rises to 2.6 m at
// the tip, 20.7 m from the nose.
const WING = {
  y0: 1.98, y1: 17.05,
  le: (y) => 12.4 + (y - 1.98) * 0.548,
  te: (y) => (y < 6.4 ? 18.9 : 18.9 + (y - 6.4) * 0.282),
  zc: (y) => 1.2 + (y - 1.98) * 0.0805,
  th: (y, c) => c * (0.152 - 0.045 * (y - 1.98) / 15.07),
};
const SHARKLET_TOP = 4.98;         // above the keel (ground clearance 6.71 m)

// The belly fairing bulges out round the wing box and shows from the side.
const BELLY_FAIRING = [[10.65, 0.93], [10.8, 1.3], [11.1, 1.57], [11.48, 1.7], [12.4, 1.78], [13.4, 1.81], [15, 1.72],
  [18.08, 1.37], [19.77, 1.27], [21.25, 0.98], [21.9, 0.59], [21.85, 0.44], [20.76, 0.1], [19.77, -0.03], [18, -0.06],
  [14, -0.04], [11.56, 0.17], [10.92, 0.39], [10.7, 0.65]];

// Nacelles (fan cowl from front to front + len, round about centre cy, narrowing to lipTo at the
// back), exhaust cores and plugs, and the pylons, traced from Airbus's drawings; the lowest point
// matches the ground clearance tables (CFM56 0.58 m, LEAP 0.46 m). Airbus has no side view of the
// IAE V2500's nacelle: it is drawn as the long duct it is, sized to the engine's dimensions and
// its 0.76 m ground clearance.
const ENGINES = {
  a320_engines_cfm: {
    front: 11.72, len: 3.2, r: 1.1, cy: 0.03, lipTo: 0.77, taper: 0.5, core: { len: 1.18, r0: 0.58, r1: 0.39 }, plug: 0.3,
    pylon: [[12.15, 1.08], [15, 1.47], [18.67, 1.37], [17.25, 0.47], [16.1, 0.47], [14.95, 0.62], [14, 0.95]],
  },
  a320_engines_iae: {
    front: 11.6, len: 4.6, r: 1.0, cy: 0.03, lipTo: 0.6, taper: 0.55, core: null, plug: 0.35,
    pylon: [[12.1, 1.0], [15, 1.47], [18.5, 1.37], [17.3, 0.72], [16.2, 0.62], [14.5, 0.95]],
  },
  a320_engines_leap: {
    front: 11.35, len: 3.53, r: 1.37, cy: 0.07, lipTo: 0.78, taper: 0.45, core: { len: 0.82, r0: 0.61, r1: 0.36 }, plug: 0.67,
    pylon: [[12.46, 1.42], [14.8, 1.62], [17.93, 1.35], [16.79, 0.29], [15.7, 0.2], [14.88, 0.5], [14.2, 1.15]],
  },
};
const CANOES = [4.2, 8.5, 12.5];   // flap track fairings, out from the centreline (bottoms 0.9, 1.3, 1.7 m)
const ENGINE_Y = 5.75;             // engine and pylon, out from the centreline
const MAIN_GEAR = { x: 17.71, y: 3.8, r: 0.59 };
const NOSE_GEAR = { x: 5.07, r: 0.385 };

// ------------------------------------------------------------------ the sheets

function pixelsOf(img, w, h, nearest = false) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = !nearest;
  ctx.drawImage(img, 0, 0, w, h);
  return { w, h, d: ctx.getImageData(0, 0, w, h).data };
}

// A sheet as the side view needs it: areas the model hides and unused areas are filled from the
// paint around them; unused areas can be made see-through (for outlines taken from the sheet).
// The zone codes stay with it (P.z) for the parts that need them.
const surfaces = new WeakMap();
function surfaceOf(img, zones, size, clearUnused) {
  let byKey = surfaces.get(img);
  if (!byKey) surfaces.set(img, (byKey = new Map()));
  const key = size + (zones ? 'z' : '') + (clearUnused ? 'c' : '');
  if (byKey.has(key)) return byKey.get(key);
  const P = pixelsOf(img, size, size);
  P.size = size;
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
function meanPaint(P, rect) {
  const k = P.size / KIT;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.floor(rect.y * k); y < (rect.y + rect.h) * k; y++) for (let x = Math.floor(rect.x * k); x < (rect.x + rect.w) * k; x++) {
    const i = (y * P.size + x) * 4;
    if (P.z) { const z = P.z[i] & 3; if (z === 0 || z === 3) continue; }
    r += P.d[i]; g += P.d[i + 1]; b += P.d[i + 2]; n++;
  }
  return n ? [r / n, g / n, b / n] : [214, 218, 222];
}

// bilinear sample into out[0..3]
function sample(P, x, y, out) {
  const S = P.size;
  x = Math.min(S - 1.001, Math.max(0, x - 0.5)); y = Math.min(S - 1.001, Math.max(0, y - 0.5));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const i = (y0 * S + x0) * 4, j = i + S * 4, d = P.d;
  for (let c = 0; c < 4; c++) {
    const a = d[i + c] + (d[i + 4 + c] - d[i + c]) * fx, b = d[j + c] + (d[j + 4 + c] - d[j + c]) * fx;
    out[c] = a + (b - a) * fy;
  }
  return out;
}

// The cabin windows are geometry on the model, not paint: the kit marks each one with a keep-clear
// shape. This finds them in their row and draws a glass mask on the fuselage sheet's layout.
const glassMasks = new WeakMap();
function glassMask(zones, S) {
  if (glassMasks.has(zones)) return glassMasks.get(zones);
  const Z = pixelsOf(zones, S, S, true).d;
  const f = S / 2048, strip = S * 921.6 / KIT;
  const keep = new Uint8Array(S * S);
  for (let i = 0; i < S * S; i++) keep[i] = (Z[i * 4] & 3) === 2 ? 1 : 0;
  const mask = new Float32Array(S * S);
  for (const c of connectedComponents(keep, S)) {
    const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1, a = c.pixels.length;
    const cx = (c.x0 + c.x1 + 1) / 2, cy = (c.y0 + c.y1 + 1) / 2;
    const s = Math.floor(cy / strip), v = (cy - s * strip) / strip;
    if (s > 3) continue;
    const cabin = a > 480 * f * f && a < 820 * f * f && w > 22 * f && w < 38 * f && h > 20 * f && h < 31 * f && v < 0.5;
    if (cabin) {
      // a rounded window inside its keep-clear halo
      const rx = w * 0.3, ry = h * 0.37;
      for (let y = Math.floor(cy - ry - 1); y <= cy + ry + 1; y++) for (let x = Math.floor(cx - rx - 1); x <= cx + rx + 1; x++) {
        const dx = Math.abs(x + 0.5 - cx) / rx, dy = Math.abs(y + 0.5 - cy) / ry;
        const e = Math.pow(dx, 2.6) + Math.pow(dy, 2.6);
        if (e < 1.25) mask[y * S + x] = Math.max(mask[y * S + x], Math.min(1, (1.25 - e) * 4));
      }
    }
  }
  glassMasks.set(zones, mask);
  return mask;
}

function maskAt(mask, S, x, y) {
  x = Math.min(S - 1.001, Math.max(0, x - 0.5)); y = Math.min(S - 1.001, Math.max(0, y - 0.5));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * S + x0;
  const a = mask[i] + (mask[i + 1] - mask[i]) * fx, b = mask[i + S] + (mask[i + S + 1] - mask[i + S]) * fx;
  return a + (b - a) * fy;
}

// ------------------------------------------------------------------ drawing

const rgb = (c, k = 1, add = 0) => `rgb(${Math.round(Math.min(255, c[0] * k + add))},${Math.round(Math.min(255, c[1] * k + add))},${Math.round(Math.min(255, c[2] * k + add))})`;

// light on a round body: theta is the angle of the surface normal from straight up (0 .. PI)
function lighting(theta) {
  const sn = Math.sin(theta), cs = Math.cos(theta);
  const diff = Math.max(0, 0.53 * sn + 0.85 * cs);
  const spec = Math.pow(Math.max(0, 0.874 * sn + 0.486 * cs), 36);
  return { shade: 0.56 + 0.5 * diff - (theta > 2.4 ? (theta - 2.4) * 0.12 : 0), spec };
}

/**
 * canvas: target; images: { a320_fuselage, a320_tail, a320_wings, a320_engines_* } (images or bitmaps,
 * square, any size); zones: the same keys, the kit's zone maps; side: 'left' | 'right'; engine: sheet id;
 * wrap: the side-view table image (remap/nvan-a320/side-view.png).
 */
export function drawProfile(canvas, images, { side = 'left', engine = 'a320_engines_cfm', dark = false, zones = {}, wrap = null } = {}) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const flip = side === 'right';
  const top = FIN_ROOT_Z + FIN_H;
  const s = Math.min((W * 0.94) / LEN, (H - 30) / (top - GROUND));   // px per metre
  const margin = (W - LEN * s) / 2;
  const groundY = H - 12;
  const X = (m) => (flip ? W - margin - m * s : margin + m * s);
  const Y = (z) => groundY - (z - GROUND) * s;
  const M = (px) => (flip ? W - margin - px : px - margin) / s;        // px -> metres from the nose

  // one layer of pixels, composited over what is drawn so far
  const layer = (paint) => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const lc = c.getContext('2d');
    const img = lc.createImageData(W, H);
    const o = img.data;
    const put = (x, y, r, g, b, a = 255) => {
      if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
      const i = (y * W + x) * 4, t = a / 255, keep = 1 - t;
      o[i] = r * t + o[i] * keep; o[i + 1] = g * t + o[i + 1] * keep; o[i + 2] = b * t + o[i + 2] * keep;
      o[i + 3] = Math.min(255, a + o[i + 3] * keep);
    };
    paint(put);
    lc.putImageData(img, 0, 0);
    ctx.drawImage(c, 0, 0);
  };
  const poly = (pts, fill) => {
    ctx.beginPath();
    pts.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Y(z)) : ctx.moveTo(X(x), Y(z))));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  const vgrad = (z0, z1, stops) => {
    const g = ctx.createLinearGradient(0, Y(z0), 0, Y(z1));
    stops.forEach(([o, c]) => g.addColorStop(o, c));
    return g;
  };

  const tmp = [0, 0, 0, 0];
  const fus = images.a320_fuselage && surfaceOf(images.a320_fuselage, zones.a320_fuselage, 2048, false);
  const tail = images.a320_tail && surfaceOf(images.a320_tail, zones.a320_tail, 1024, true);
  const wings = images.a320_wings && surfaceOf(images.a320_wings, zones.a320_wings, 1024, true);
  const eng = images[engine] && surfaceOf(images[engine], zones[engine], 1024, false);
  const E = ENGINES[engine] || ENGINES.a320_engines_cfm;

  const belly = fus && fus.z ? meanPaint(fus, { x: 0, y: 3686, w: 2460, h: 410 }) : [205, 210, 214];
  const htp = tail && tail.z ? meanPaint(tail, { x: 920, y: 2080, w: 2240, h: 1000 }) : [236, 238, 240];
  const wingCol = wings && wings.z ? meanPaint(wings, flip ? { x: 2048, y: 1150, w: 2048, h: 1200 } : { x: 0, y: 1150, w: 2048, h: 1200 }) : [226, 229, 232];
  const pylonCol = eng && eng.z ? meanPaint(eng, { x: 220, y: 3160, w: 1520, h: 400 }) : [214, 218, 222];

  // ---- ground shadow
  ctx.save();
  ctx.filter = `blur(${Math.max(2, s * 0.25)}px)`;
  ctx.fillStyle = dark ? 'rgba(0,0,0,.42)' : 'rgba(6,34,38,.28)';
  ctx.beginPath();
  ctx.ellipse(X(LEN * 0.5), Y(GROUND) - 1, LEN * s * 0.47, 0.22 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(X(15.5), Y(GROUND) - 1, 8 * s, 0.32 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // ---- fin (behind the fuselage): the tail sheet's fin, root on the tail's crown line
  if (tail) layer((put) => {
    const k = tail.size / KIT;
    const xA = FIN.x0 + 59 * FIN.sx, xB = FIN.x0 + 2047 * FIN.sx;
    const p0 = Math.floor(Math.min(X(xA), X(xB))), p1 = Math.ceil(Math.max(X(xA), X(xB)));
    for (let py = Math.floor(Y(top)); py < Y(FIN_ROOT_Z - 0.6); py++) {
      const z = (groundY - py - 0.5) / s + GROUND;
      const ky = FIN.rootRow - (z - FIN_ROOT_Z) / FIN.sz;
      if (ky < 400 || ky > 2080) continue;
      const shade = 0.9 + 0.1 * Math.min(1, (z - FIN_ROOT_Z) / FIN_H);
      for (let px = p0; px <= p1; px++) {
        let kx = (M(px + 0.5) - FIN.x0) / FIN.sx;
        if (kx < 0 || kx >= 2048) continue;
        if (flip) kx = 4095 - kx;               // the right fin is the mirror image
        sample(tail, kx * k, ky * k, tmp);
        if (tmp[3] < 8) continue;
        put(px, py, tmp[0] * shade, tmp[1] * shade, tmp[2] * shade, tmp[3]);
      }
    }
  });

  // ---- fuselage, belly fairing, windows and the tailplane's root
  const ROOTS = [[2872, 1220, 3700, 1512], [388, 3072, 1220, 3352]]; // stabiliser root on the left and right rear strips
  if (fus) {
    const S = fus.size, k = S / KIT;
    const glass = zones.a320_fuselage ? glassMask(zones.a320_fuselage, S) : null;
    const W8 = wrapOf(wrap), at = [0, 0];
    layer((put) => {
      const x0 = Math.floor(Math.min(X(0), X(LEN))), x1 = Math.ceil(Math.max(X(0), X(LEN)));
      for (let px = x0; px <= x1; px++) {
        const m = M(px + 0.5);
        if (m < 0 || m > LEN) continue;
        const yt = Y(TOP(m)), yb = Y(BOT(m)), ybb = Y(BOT(m) - FAIRING(m));
        // texture footprint of one screen pixel along the fuselage, for a little supersampling
        const du = (2 * KIT / LEN) / s * k * 0.25 * (flip ? -1 : 1);
        for (let py = Math.floor(yt); py <= Math.ceil(ybb); py++) {
          let a = 255;
          if (py < yt) a = 255 * (1 - (yt - py));
          if (py + 1 > ybb) a = Math.min(a, 255 * (ybb - py));
          if (a <= 0) continue;
          let r, g, b, theta;
          if (py + 0.5 <= yb) {
            const t = Math.min(1, Math.max(0, (py + 0.5 - yt) / (yb - yt)));
            const v = Math.acos(1 - 2 * t) / Math.PI;    // crown 0 .. keel 1, as seen from the side
            theta = Math.PI * v;
            const z = (groundY - py - 0.5) / s + GROUND;
            if (!W8 || !wrapAt(W8, flip, m, Math.min(TOP(m), Math.max(BOT(m), z)), at)) continue;
            const sx = at[0], ky = at[1];
            const tx = sx * k, ty = ky * k;
            const zc = fus.z ? fus.z[((ty | 0) * S + (tx | 0)) * 4] & 3 : 1;
            const root = ROOTS.find(([ax, ay, bx, by]) => sx >= ax && sx <= bx && ky >= ay && ky <= by);
            if (root && zc !== 1) {
              // the tailplane's root covers this on the model: carry on the paint from just above
              // and below it (the tailplane itself is drawn over it later)
              const f = (ky - root[1]) / (root[3] - root[1]);
              sample(fus, tx, (root[1] - 8) * k, tmp);
              r = tmp[0] * (1 - f); g = tmp[1] * (1 - f); b = tmp[2] * (1 - f);
              sample(fus, tx, (root[3] + 8) * k, tmp);
              r += tmp[0] * f; g += tmp[1] * f; b += tmp[2] * f;
            } else if (zc === 3 || zc === 0) {
              // hidden by the wing-root fairing on the model: the fairing shows here
              [r, g, b] = belly;
            } else {
              r = g = b = 0;
              for (const o of [-1.5, -0.5, 0.5, 1.5]) { sample(fus, tx + o * du, ty, tmp); r += tmp[0]; g += tmp[1]; b += tmp[2]; }
              r /= 4; g /= 4; b /= 4;
            }
            const gl = glass ? maskAt(glass, S, tx, ty) : 0;
            const L = lighting(theta);
            r = r * L.shade + 255 * L.spec * 0.3; g = g * L.shade + 255 * L.spec * 0.3; b = b * L.shade + 255 * L.spec * 0.3;
            if (gl > 0) {
              const gr = 26 + 30 * L.spec + 10 * (1 - v), gg = 33 + 34 * L.spec + 12 * (1 - v), gb = 42 + 40 * L.spec + 14 * (1 - v);
              r += (gr - r) * gl; g += (gg - g) * gl; b += (gb - b) * gl;
            }
          } else {
            // the fairing's bulge below the keel
            theta = Math.PI * (0.9 + 0.1 * Math.min(1, (py + 0.5 - yb) / Math.max(1, ybb - yb)));
            const L = lighting(theta);
            [r, g, b] = belly.map((q) => q * L.shade);
          }
          put(px, py, Math.min(255, r), Math.min(255, g), Math.min(255, b), a);
        }
      }
    });
  }

  // ---- cockpit windows, traced from Airbus's side view: the windscreen's side panel, a parallelogram
  // raked like the windscreen; the sliding window, raked at the front and upright at the back; the
  // aft window, upright with its top aft corner cut off. The kit's own window outlines sit at the same
  // stations (1.4 to 3.25 m from the nose).
  if (fus) {
    const panes = [
      [[1.42, 2.47], [1.86, 2.92], [2.19, 2.92], [1.78, 2.47]],
      [[1.9, 2.43], [2.27, 2.92], [2.64, 2.92], [2.64, 2.43]],
      [[2.7, 2.43], [2.7, 2.92], [3.12, 2.92], [3.24, 2.8], [3.24, 2.43]],
    ];
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, 0.04 * s);
    for (const pts of panes) {
      const g = vgrad(2.92, 2.43, [[0, '#3a4954'], [0.4, '#1a232b'], [1, '#0c1116']]);
      poly(pts, g);
      ctx.strokeStyle = g;
      ctx.stroke();
    }
  }

  // ---- the near tailplane, seen edge-on as Airbus draws it: a slim wedge from its root, rising with
  // the dihedral to the tip
  if (fus) {
    const up = [[32.2, 2.94], [33.5, 3.1], [34.8, 3.29], [35.85, 3.53], [36.9, 3.56]];
    const lo = [[37.02, 3.52], [36.4, 3.35], [35.6, 3.02], [34.3, 2.8], [33.5, 2.74], [32.8, 2.78]];
    poly([...up, ...lo], vgrad(3.56, 2.74, [[0, rgb(htp, 1.04)], [0.45, rgb(htp, 0.9)], [1, rgb(htp, 0.66)]]));
    ctx.strokeStyle = rgb(htp, 0.55);
    ctx.lineWidth = Math.max(0.6, 0.015 * s);
    ctx.beginPath();
    [...up, ...lo, up[0]].forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Y(z)) : ctx.moveTo(X(x), Y(z))));
    ctx.stroke();
  }

  // ---- APU exhaust at the tail cone's tip
  {
    const zt = TOP(LEN), zb = BOT(LEN), zc = (zt + zb) / 2;
    ctx.fillStyle = '#3b4146';
    ctx.beginPath();
    ctx.ellipse(X(LEN - 0.05), Y(zc), 0.1 * s, (zt - zb) * 0.42 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#15181a';
    ctx.beginPath();
    ctx.ellipse(X(LEN), Y(zc), 0.06 * s, (zt - zb) * 0.3 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---- the belly fairing round the wing box, in the belly colour
  if (fus) {
    poly(BELLY_FAIRING, vgrad(1.8, -0.06, [[0, rgb(belly, 1.0)], [0.55, rgb(belly, 0.86)], [1, rgb(belly, 0.62)]]));
    ctx.strokeStyle = rgb(belly, 0.62);
    ctx.lineWidth = Math.max(0.6, 0.015 * s);
    ctx.stroke();
  }

  // ---- wing, seen from the side: each spanwise section is a thin airfoil, the tip nearest
  const naca = (x) => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4);
  const wingPart = (ya, yb) => {
    for (let y = ya; y < yb; y += 0.12) {
      const le = WING.le(y), te = WING.te(y), c = te - le, th = WING.th(y, c), zc = WING.zc(y);
      const pts = [];
      for (let i = 0; i <= 16; i++) { const t = (i / 16) ** 1.6; pts.push([le + t * c, zc + th * naca(t) * 0.62 + th * 0.12 * Math.sin(Math.PI * t)]); }
      for (let i = 16; i >= 0; i--) { const t = (i / 16) ** 1.6; pts.push([le + t * c, zc - th * naca(t) * 0.38]); }
      const near = (y - WING.y0) / (WING.y1 - WING.y0);
      poly(pts, vgrad(zc + th * 0.5, zc - th * 0.4, [[0, rgb(wingCol, 0.9)], [0.3, rgb(wingCol, 0.7 + 0.06 * near)], [1, rgb(wingCol, 0.44)]]));
      // flap track fairings hang under the trailing edge
      for (const fy of CANOES) if (Math.abs(y - fy) < 0.06) {
        const a = le + 0.62 * c, b = te + 0.7, lo = zc - th * 0.3;
        const cp = [];
        for (let i = 0; i <= 12; i++) { const t = i / 12; cp.push([a + (b - a) * t, lo - 0.26 * Math.sin(Math.PI * Math.pow(t, 0.75))]); }
        cp.push([b, lo + 0.05], [a, lo + 0.05]);
        poly(cp, vgrad(lo, lo - 0.26, [[0, rgb(wingCol, 0.66)], [1, rgb(wingCol, 0.4)]]));
      }
    }
  };
  wingPart(WING.y0, MAIN_GEAR.y);

  // ---- undercarriage, as Airbus draws it
  const tyre = (x, r) => {
    const zc = GROUND + r;
    ctx.fillStyle = '#1b1d1f';
    ctx.beginPath(); ctx.arc(X(x), Y(zc), r * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2c2f32';
    ctx.beginPath(); ctx.arc(X(x), Y(zc), r * s * 0.88, 0, Math.PI * 2); ctx.fill();
    const hg = ctx.createRadialGradient(X(x) - r * s * 0.15, Y(zc) - r * s * 0.15, 1, X(x), Y(zc), r * s * 0.55);
    hg.addColorStop(0, '#d5d9dc'); hg.addColorStop(1, '#7d8489');
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.arc(X(x), Y(zc), r * s * 0.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4a5055';
    ctx.beginPath(); ctx.arc(X(x), Y(zc), r * s * 0.16, 0, Math.PI * 2); ctx.fill();
  };
  const strut = (pts, w, col) => {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.2, w * s);
    ctx.beginPath();
    pts.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Y(z)) : ctx.moveTo(X(x), Y(z))));
    ctx.stroke();
  };
  const metalV = (z0, z1) => vgrad(z0, z1, [[0, '#d4d8db'], [1, '#8d9499']]);
  {
    // main gear: the leg behind its big fairing door, which reaches down to just above the tyre
    const x = MAIN_GEAR.x, dx = x - 17.83;            // the drawing's wheel sits at 17.83 m
    strut([[17.92 + dx, 0.3], [17.86 + dx, -1.05]], 0.16, '#9aa1a6');
    tyre(x, MAIN_GEAR.r);
    strut([[17.84 + dx, -0.5], [17.83 + dx, GROUND + MAIN_GEAR.r]], 0.1, '#c9ced3');
    const door = [[16.76, 0.3], [16.76, -0.03], [16.86, -0.09], [17.48, -0.21], [17.6, -0.3], [17.62, -0.55],
      [17.88, -0.49], [17.98, -0.4], [17.93, 0.3]].map(([px, pz]) => [px + dx, pz]);
    poly(door, vgrad(0.3, -0.55, [[0, rgb(belly, 0.95)], [1, rgb(belly, 0.7)]]));
    ctx.strokeStyle = rgb(belly, 0.55); ctx.lineWidth = Math.max(0.6, 0.015 * s); ctx.stroke();

    // nose gear: the door box at the top, a raked leg, the drag brace running forward to the keel
    const nx = NOSE_GEAR.x, ndx = nx - 5.21;           // the drawing's wheel sits at 5.21 m
    const n = (px, pz) => [px + ndx, pz];
    strut([n(4.76, 0), n(5.2, -0.6)], 0.07, '#6b7177');
    poly([n(5.27, -0.3), n(5.41, -0.3), n(5.38, -0.75), n(5.33, -1.02), n(5.24, -1.02), n(5.2, -0.62)], metalV(-0.3, -1.02));
    strut([n(5.24, -1.0), n(5.21, GROUND + NOSE_GEAR.r)], 0.08, '#c9ced3');
    strut([n(5.02, -0.82), n(5.2, -0.86)], 0.05, '#6b7177');
    strut([n(5.38, -0.86), n(5.62, -0.9)], 0.05, '#6b7177');
    tyre(nx, NOSE_GEAR.r);
    const bz = BOT(nx);
    poly([n(5.13, bz), n(5.52, bz), n(5.6, bz - 0.1), n(5.6, -0.3), n(5.13, -0.3)], vgrad(bz, -0.3, [[0, rgb(belly, 0.9)], [1, rgb(belly, 0.7)]]));
    poly([n(5.6, -0.2), n(5.68, -0.22), n(5.68, -0.55), n(5.46, -0.42)], rgb(belly, 0.72));
    ctx.fillStyle = '#f6f3e6';
    ctx.beginPath(); ctx.arc(X(nx + 0.02), Y(-0.86), Math.max(1.2, 0.05 * s), 0, Math.PI * 2); ctx.fill();
  }

  wingPart(MAIN_GEAR.y, ENGINE_Y);

  // ---- pylon
  poly(E.pylon, vgrad(1.6, 0.2, [[0, rgb(pylonCol, 0.98, 6)], [1, rgb(pylonCol, 0.74)]]));

  // ---- engine: exhaust core and plug, the textured nacelle, the inlet lip
  {
    const f = E.front, L = E.len, cy = E.cy;
    const metal = (z0, z1) => vgrad(z0, z1, [[0, '#d7dbde'], [0.45, '#9aa1a7'], [1, '#4d5459']]);
    let tailX = f + L, tailR = E.r * E.lipTo * 0.62;
    if (E.core) {
      const c = E.core;
      poly([[f + L - 0.1, cy + c.r0], [f + L + c.len, cy + c.r1], [f + L + c.len, cy - c.r1], [f + L - 0.1, cy - c.r0]], metal(cy + c.r0, cy - c.r0));
      tailX = f + L + c.len; tailR = c.r1 * 0.78;
    }
    poly([[tailX - 0.05, cy + tailR], [tailX + E.plug, cy + 0.03], [tailX + E.plug, cy - 0.03], [tailX - 0.05, cy - tailR]],
      vgrad(cy + tailR, cy - tailR, [[0, '#8b9196'], [0.5, '#5d6368'], [1, '#2f3438']]));
    if (eng) {
      const k = eng.size / KIT;
      // the outer side is the top half of each engine strip (left engine: strip 1, inlet on the left)
      const rowTop = flip ? 1229 : 0, rowBot = rowTop + 614, colStart = 128, colEnd = 3700;
      const radius = (xn) => E.r * (xn < 0.07 ? 0.9 + 0.1 * Math.sin((xn / 0.07) * Math.PI / 2)
        : xn > E.taper ? 1 - (1 - E.lipTo) * ((xn - E.taper) / (1 - E.taper)) ** 1.4 : 1);
      layer((put) => {
        const pa = Math.floor(Math.min(X(f), X(f + L))), pb = Math.ceil(Math.max(X(f), X(f + L)));
        for (let px = pa; px <= pb; px++) {
          const xn = (M(px + 0.5) - f) / L;
          if (xn < 0 || xn > 1) continue;
          const r = radius(xn) * s, yc = Y(cy);
          let kx = colStart + xn * (colEnd - colStart);
          if (flip) kx = KIT - 1 - kx;
          for (let py = Math.floor(yc - r); py <= Math.ceil(yc + r); py++) {
            const t = (py + 0.5 - (yc - r)) / (2 * r);
            let a = 255;
            if (t < 0) a = 255 * (1 + t * 2 * r); else if (t > 1) a = 255 * (1 - (t - 1) * 2 * r);
            if (a <= 0) continue;
            const tt = Math.min(1, Math.max(0, t));
            const v = Math.acos(1 - 2 * tt) / Math.PI;
            sample(eng, kx * k, (rowTop + v * (rowBot - rowTop - 1)) * k, tmp);
            const Lt = lighting(Math.PI * v);
            put(px, py, Math.min(255, tmp[0] * Lt.shade + 70 * Lt.spec), Math.min(255, tmp[1] * Lt.shade + 70 * Lt.spec), Math.min(255, tmp[2] * Lt.shade + 70 * Lt.spec), a);
          }
        }
      });
    }
    // polished inlet lip
    const lx = X(f + 0.02), ry = E.r * 0.92 * s;
    const lg = ctx.createLinearGradient(0, Y(cy) - ry, 0, Y(cy) + ry);
    lg.addColorStop(0, '#f1f3f4'); lg.addColorStop(0.5, '#b8bec3'); lg.addColorStop(1, '#6f767c');
    ctx.fillStyle = lg;
    ctx.beginPath(); ctx.ellipse(lx, Y(cy), Math.max(1.5, 0.09 * s), ry, 0, 0, Math.PI * 2); ctx.fill();
  }

  wingPart(ENGINE_Y, WING.y1);

  // ---- sharklet: the wing sheet's own wingtip artwork, standing on the tip
  {
    const tipLE = WING.le(WING.y1), zt = WING.zc(WING.y1);
    // left view: the left wingtip's first shape (its tip up and aft, to the right);
    // right view: the right wingtip's first shape, which leans the other way
    // only the winglet itself: the sheet's shape runs on into the wingtip's top below it
    const rect = flip ? { x: 2040, y: 3060, w: 1000, h: 780 } : { x: 0, y: 3060, w: 1000, h: 780 };
    const xa = tipLE - 0.05, xb = tipLE + 2.4, za = SHARKLET_TOP, zb = zt + 0.05;
    if (wings) layer((put) => {
      const k = wings.size / KIT;
      const pa = Math.floor(Math.min(X(xa), X(xb))), pb = Math.ceil(Math.max(X(xa), X(xb)));
      for (let py = Math.floor(Y(za)); py <= Math.ceil(Y(zb)); py++) {
        const z = (groundY - py - 0.5) / s + GROUND;
        const ky = rect.y + (za - z) / (za - zb) * rect.h;
        for (let px = pa; px <= pb; px++) {
          const m = M(px + 0.5);
          // screen-left to screen-right across the sheet's rectangle
          const fx = flip ? (xb - m) / (xb - xa) : (m - xa) / (xb - xa);
          if (fx < 0 || fx > 1) continue;
          sample(wings, (rect.x + fx * rect.w) * k, ky * k, tmp);
          if (tmp[3] < 8) continue;
          const sh = 0.82 + 0.2 * Math.min(1, (z - zb) / (za - zb));
          put(px, py, tmp[0] * sh, tmp[1] * sh, tmp[2] * sh, tmp[3]);
        }
      }
    });
    else poly([[tipLE, zt], [tipLE + 1.5, zt + 0.05], [tipLE + 2.35, za], [tipLE + 1.95, za]], rgb(wingCol));
  }
}
