export interface OptColor {
  on: boolean;
  hex: string;
}

export type CheatStyle = 'none' | 'single' | 'double' | 'thickthin';
export type SwooshStyle = 'none' | 'sweep' | 'band' | 'wave';
export type FinDesign = 'none' | 'split' | 'stripe' | 'diagonal' | 'swoosh';
export type WingtipMode = 'off' | 'one' | 'two';

export interface Design {
  fuselage: { base: string; belly: OptColor; bellyLine: number };
  cheatline: { style: CheatStyle; color1: string; color2: string; height: number; thickness: number };
  swoosh: { style: SwooshStyle; color: string; start: number; height: number; rise: number; thickness: number; continueFin: boolean };
  fin: { color: string; design: FinDesign; accent: string; position: number; size: number };
  engines: { cowling: OptColor; pylon: OptColor };
  wings: { upper: OptColor; lower: OptColor };
  wingtips: { mode: WingtipMode; color: string; color2: string };
  text: {
    titles: string;
    titlesColor: string;
    registration: string;
    regTop: boolean;
  };
}

export function defaultDesign(): Design {
  return {
    fuselage: { base: '#ffffff', belly: { on: true, hex: '#c9ced6' }, bellyLine: 0.3 },
    cheatline: { style: 'thickthin', color1: '#1d4e89', color2: '#e0a526', height: 0.48, thickness: 0.05 },
    swoosh: { style: 'sweep', color: '#1d4e89', start: 0.55, height: 0.15, rise: 0.75, thickness: 0.35, continueFin: true },
    fin: { color: '#1d4e89', design: 'stripe', accent: '#e0a526', position: 0.55, size: 0.12 },
    engines: { cowling: { on: true, hex: '#1d4e89' }, pylon: { on: false, hex: '#c9ced6' } },
    wings: { upper: { on: false, hex: '#d8dbe0' }, lower: { on: false, hex: '#c9ced6' } },
    wingtips: { mode: 'two', color: '#1d4e89', color2: '#e0a526' },
    text: { titles: 'LIVERY LEGEND', titlesColor: '#1d4e89', registration: 'XX-LVY', regTop: false },
  };
}

export const QUICK_SWATCHES = [
  '#ffffff', '#e9ecef', '#adb5bd', '#495057', '#111111',
  '#b3001b', '#e4572e', '#f3a712', '#ffd23f', '#2e933c',
  '#0b6e4f', '#17bebb', '#1d4e89', '#3a0ca3', '#7209b7',
  '#d81159', '#8f2d56', '#5c4033', '#c0a080', '#00296b',
];

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  const n = parseInt(full.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}

/** Relative luminance 0..1 (sRGB). */
export function luminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Black or white, whichever reads better on the given paint. */
export function contrastText(r: number, g: number, b: number): string {
  const L = luminance(r, g, b);
  return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '#000000' : '#ffffff';
}
