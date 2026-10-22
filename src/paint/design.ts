export interface OptColor {
  on: boolean;
  hex: string;
}

export const CHEAT_STYLES = ['none', 'single', 'double', 'thickthin'] as const;
export const SWOOSH_STYLES = ['none', 'sweep', 'band', 'wave'] as const;
export const FIN_DESIGNS = ['none', 'split', 'stripe', 'diagonal', 'swoosh'] as const;
export const WINGTIP_MODES = ['off', 'one', 'two'] as const;
export const TITLE_FONTS = ['modern', 'classic', 'italic'] as const;
export const LOGO_PLACEMENTS = ['fin', 'fuselage-fwd', 'fuselage-aft', 'nose'] as const;

export type CheatStyle = (typeof CHEAT_STYLES)[number];
export type SwooshStyle = (typeof SWOOSH_STYLES)[number];
export type FinDesign = (typeof FIN_DESIGNS)[number];
export type WingtipMode = (typeof WINGTIP_MODES)[number];
export type TitleFont = (typeof TITLE_FONTS)[number];
export type LogoPlacement = (typeof LOGO_PLACEMENTS)[number];

/**
 * A logo/emblem layer. The pixels live outside the design (see paint/logos.ts),
 * keyed by `id`, so the design itself stays plain JSON.
 */
export interface LogoLayer {
  id: string;
  name: string;
  /** Where the image came from (a URL found by the AI, or "upload"). */
  source: string;
  enabled: boolean;
  placement: LogoPlacement;
  /** Height as a fraction of the fin height (fin) or fuselage height (elsewhere). */
  size: number;
  /** Offsets in the same units, -0.5..0.5. */
  dx: number;
  dy: number;
  /**
   * Directional emblems face forward on both sides, i.e. appear mirrored on the
   * right side. Off for lettering, which must read normally on both sides.
   */
  mirrorRight: boolean;
}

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
    titlesFont: TitleFont;
    registration: string;
    regTop: boolean;
  };
  logos: LogoLayer[];
}

/** Slider ranges, shared by the UI and by validation of AI-generated designs. */
export const DESIGN_RANGES = {
  'fuselage.bellyLine': [0.05, 0.6],
  'cheatline.height': [0.1, 0.95],
  'cheatline.thickness': [0.01, 0.2],
  'swoosh.start': [0.05, 0.85],
  'swoosh.height': [-0.2, 0.9],
  'swoosh.rise': [0, 1.5],
  'swoosh.thickness': [0.05, 1],
  'fin.position': [0, 1],
  'fin.size': [0.02, 0.8],
  'logo.size': [0.05, 1.2],
  'logo.offset': [-0.5, 0.5],
} as const satisfies Record<string, readonly [number, number]>;

export function defaultDesign(): Design {
  return {
    fuselage: { base: '#ffffff', belly: { on: true, hex: '#c9ced6' }, bellyLine: 0.3 },
    cheatline: { style: 'thickthin', color1: '#1d4e89', color2: '#e0a526', height: 0.48, thickness: 0.05 },
    swoosh: { style: 'sweep', color: '#1d4e89', start: 0.55, height: 0.15, rise: 0.75, thickness: 0.35, continueFin: true },
    fin: { color: '#1d4e89', design: 'stripe', accent: '#e0a526', position: 0.55, size: 0.12 },
    engines: { cowling: { on: true, hex: '#1d4e89' }, pylon: { on: false, hex: '#c9ced6' } },
    wings: { upper: { on: false, hex: '#d8dbe0' }, lower: { on: false, hex: '#c9ced6' } },
    wingtips: { mode: 'two', color: '#1d4e89', color2: '#e0a526' },
    text: { titles: 'LIVERY LEGEND', titlesColor: '#1d4e89', titlesFont: 'modern', registration: 'XX-LVY', regTop: false },
    logos: [],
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
