import { QUICK_SWATCHES, hexToRgb, rgbToHex } from '../paint/design';
import { h } from './dom';

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d) {
    if (mx === r) hh = ((g - b) / d) % 6;
    else if (mx === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh *= 60;
    if (hh < 0) hh += 360;
  }
  return [hh, mx ? d / mx : 0, mx];
}

export function hsvToRgb(hh: number, s: number, v: number): [number, number, number] {
  const c = v * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = v - c;
  const [r, g, b] =
    hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export interface ColorFieldOptions {
  label: string;
  get: () => string;
  set: (hex: string) => void;
  /** Optional colours have an on/off tick. */
  enabled?: { get: () => boolean; set: (on: boolean) => void };
  onChange: () => void;
}

const DISC = 168;

/** A colour row: optional tick, label, swatch; clicking opens a hue/saturation disc, brightness slider, swatches and hex box. */
export function colorField(o: ColorFieldOptions): HTMLElement {
  let [hue, sat, val] = rgbToHsv(...hexToRgb(o.get()));
  const swatchBtn = h('button', { class: 'swatch-btn', type: 'button', title: 'Choose colour' });
  const hexLabel = h('span', { class: 'hex-label' });
  const tick = o.enabled ? (h('input', { type: 'checkbox' }) as HTMLInputElement) : null;
  const row = h('div', { class: 'color-row' }, tick ? h('label', { class: 'tick' }, tick) : null, h('span', { class: 'color-label' }, o.label), hexLabel, swatchBtn);

  const disc = h('canvas', { class: 'disc', width: DISC, height: DISC }) as HTMLCanvasElement;
  const bright = h('input', { type: 'range', min: 0, max: 100, step: 1, class: 'bright' }) as HTMLInputElement;
  const hexIn = h('input', { type: 'text', class: 'hex-in', maxlength: 7, spellcheck: 'false' }) as HTMLInputElement;
  const swatches = h('div', { class: 'swatches' });
  const pop = h('div', { class: 'color-pop', hidden: true }, h('div', { class: 'disc-wrap' }, disc), h('label', { class: 'bright-row' }, 'Brightness', bright), swatches, h('label', { class: 'hex-row' }, 'Hex', hexIn));
  const wrap = h('div', { class: 'color-field' }, row, pop);

  const drawDisc = () => {
    const ctx = disc.getContext('2d')!;
    const img = ctx.createImageData(DISC, DISC);
    const R = DISC / 2;
    for (let y = 0; y < DISC; y++) {
      for (let x = 0; x < DISC; x++) {
        const dx = x + 0.5 - R, dy = y + 0.5 - R, d = Math.hypot(dx, dy);
        const i = (y * DISC + x) * 4;
        if (d > R) continue;
        const [r, g, b] = hsvToRgb(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360, Math.min(1, d / R), val);
        img.data[i] = r;
        img.data[i + 1] = g;
        img.data[i + 2] = b;
        img.data[i + 3] = d > R - 1 ? 255 * (R - d) : 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const a = (hue * Math.PI) / 180;
    ctx.beginPath();
    ctx.arc(R + Math.cos(a) * sat * R, R + Math.sin(a) * sat * R, 6, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = val > 0.5 ? '#000' : '#fff';
    ctx.stroke();
  };

  const sync = (fromHsv: boolean) => {
    if (fromHsv) o.set(rgbToHex(...hsvToRgb(hue, sat, val)));
    const hex = o.get();
    swatchBtn.style.background = hex;
    hexLabel.textContent = hex.toUpperCase();
    hexIn.value = hex.toUpperCase();
    bright.value = String(Math.round(val * 100));
    const on = tick ? tick.checked : true;
    row.classList.toggle('off', !on);
    if (!pop.hidden) drawDisc();
  };
  const commit = () => {
    sync(true);
    o.onChange();
  };

  for (const c of QUICK_SWATCHES) {
    const b = h('button', { type: 'button', class: 'sw', title: c });
    b.style.background = c;
    b.addEventListener('click', () => {
      [hue, sat, val] = rgbToHsv(...hexToRgb(c));
      commit();
    });
    swatches.appendChild(b);
  }
  const pick = (e: PointerEvent) => {
    const r = disc.getBoundingClientRect();
    const dx = ((e.clientX - r.left) / r.width) * DISC - DISC / 2, dy = ((e.clientY - r.top) / r.height) * DISC - DISC / 2;
    hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    sat = Math.min(1, Math.hypot(dx, dy) / (DISC / 2));
    if (val < 0.05) val = 1;
    commit();
  };
  disc.addEventListener('pointerdown', (e) => {
    disc.setPointerCapture(e.pointerId);
    pick(e);
  });
  disc.addEventListener('pointermove', (e) => {
    if (e.buttons & 1) pick(e);
  });
  bright.addEventListener('input', () => {
    val = Number(bright.value) / 100;
    commit();
  });
  hexIn.addEventListener('change', () => {
    const v = hexIn.value.trim().replace(/^#?/, '#');
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) {
      [hue, sat, val] = rgbToHsv(...hexToRgb(v));
      commit();
    } else sync(false);
  });
  swatchBtn.addEventListener('click', () => {
    pop.hidden = !pop.hidden;
    if (!pop.hidden) drawDisc();
  });
  if (tick && o.enabled) {
    tick.checked = o.enabled.get();
    tick.addEventListener('change', () => {
      o.enabled!.set(tick.checked);
      sync(false);
      o.onChange();
    });
  }
  sync(false);
  return wrap;
}
