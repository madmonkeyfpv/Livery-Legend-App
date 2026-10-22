import {
  CHEAT_STYLES,
  DESIGN_RANGES,
  FIN_DESIGNS,
  LOGO_PLACEMENTS,
  SWOOSH_STYLES,
  TITLE_FONTS,
  WINGTIP_MODES,
  type Design,
  type LogoPlacement,
} from '../paint/design';

export interface PendingLogo {
  name: string;
  url: string;
  placement: LogoPlacement;
  size: number;
  mirrorRight: boolean;
}

export interface AppliedLivery {
  design: Design;
  logos: PendingLogo[];
  summary: string;
  sources: string[];
  /** Fields that were missing or invalid and kept their previous value. */
  warnings: string[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

/**
 * Merge an AI-generated livery into a design. Everything is validated: colours
 * must be hex, numbers are clamped to the UI ranges, enums must be known, and
 * anything invalid keeps the base value. Never throws on bad input.
 */
export function applyAiLivery(base: Design, raw: Raw): AppliedLivery {
  const d: Design = structuredClone(base);
  const warnings: string[] = [];
  const r: Raw = raw && typeof raw === 'object' ? raw : {};

  const color = (path: string, v: unknown, fallback: string): string => {
    if (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim())) return '#' + v.trim().replace('#', '').toLowerCase();
    if (typeof v === 'string' && /^#?[0-9a-f]{3}$/i.test(v.trim())) {
      return '#' + v.trim().replace('#', '').toLowerCase().split('').map((c) => c + c).join('');
    }
    warnings.push(path);
    return fallback;
  };
  const number = (path: string, v: unknown, range: readonly [number, number], fallback: number): number => {
    if (typeof v === 'number' && Number.isFinite(v)) return Math.min(range[1], Math.max(range[0], v));
    warnings.push(path);
    return fallback;
  };
  const flag = (path: string, v: unknown, fallback: boolean): boolean => {
    if (typeof v === 'boolean') return v;
    warnings.push(path);
    return fallback;
  };
  const oneOf = <T extends string>(path: string, v: unknown, values: readonly T[], fallback: T): T => {
    if (typeof v === 'string' && (values as readonly string[]).includes(v)) return v as T;
    warnings.push(path);
    return fallback;
  };
  const text = (v: unknown, max: number, fallback: string): string => (typeof v === 'string' ? v.trim().slice(0, max) : fallback);
  const R = DESIGN_RANGES;

  const f = r.fuselage ?? {};
  d.fuselage.base = color('fuselage.base', f.base, d.fuselage.base);
  d.fuselage.belly.on = flag('fuselage.bellyOn', f.bellyOn, d.fuselage.belly.on);
  d.fuselage.belly.hex = color('fuselage.belly', f.belly, d.fuselage.belly.hex);
  d.fuselage.bellyLine = number('fuselage.bellyLine', f.bellyLine, R['fuselage.bellyLine'], d.fuselage.bellyLine);

  const c = r.cheatline ?? {};
  d.cheatline.style = oneOf('cheatline.style', c.style, CHEAT_STYLES, d.cheatline.style);
  d.cheatline.color1 = color('cheatline.color1', c.color1, d.cheatline.color1);
  d.cheatline.color2 = color('cheatline.color2', c.color2, d.cheatline.color2);
  d.cheatline.height = number('cheatline.height', c.height, R['cheatline.height'], d.cheatline.height);
  d.cheatline.thickness = number('cheatline.thickness', c.thickness, R['cheatline.thickness'], d.cheatline.thickness);

  const s = r.swoosh ?? {};
  d.swoosh.style = oneOf('swoosh.style', s.style, SWOOSH_STYLES, d.swoosh.style);
  d.swoosh.color = color('swoosh.color', s.color, d.swoosh.color);
  d.swoosh.start = number('swoosh.start', s.start, R['swoosh.start'], d.swoosh.start);
  d.swoosh.height = number('swoosh.height', s.height, R['swoosh.height'], d.swoosh.height);
  d.swoosh.rise = number('swoosh.rise', s.rise, R['swoosh.rise'], d.swoosh.rise);
  d.swoosh.thickness = number('swoosh.thickness', s.thickness, R['swoosh.thickness'], d.swoosh.thickness);
  d.swoosh.continueFin = flag('swoosh.continueFin', s.continueFin, d.swoosh.continueFin);

  const fin = r.fin ?? {};
  d.fin.color = color('fin.color', fin.color, d.fin.color);
  d.fin.design = oneOf('fin.design', fin.design, FIN_DESIGNS, d.fin.design);
  d.fin.accent = color('fin.accent', fin.accent, d.fin.accent);
  d.fin.position = number('fin.position', fin.position, R['fin.position'], d.fin.position);
  d.fin.size = number('fin.size', fin.size, R['fin.size'], d.fin.size);

  const e = r.engines ?? {};
  d.engines.cowling.on = flag('engines.cowlingOn', e.cowlingOn, d.engines.cowling.on);
  d.engines.cowling.hex = color('engines.cowling', e.cowling, d.engines.cowling.hex);
  d.engines.pylon.on = flag('engines.pylonOn', e.pylonOn, d.engines.pylon.on);
  d.engines.pylon.hex = color('engines.pylon', e.pylon, d.engines.pylon.hex);

  const w = r.wings ?? {};
  d.wings.upper.on = flag('wings.upperOn', w.upperOn, d.wings.upper.on);
  d.wings.upper.hex = color('wings.upper', w.upper, d.wings.upper.hex);
  d.wings.lower.on = flag('wings.lowerOn', w.lowerOn, d.wings.lower.on);
  d.wings.lower.hex = color('wings.lower', w.lower, d.wings.lower.hex);

  const t = r.wingtips ?? {};
  d.wingtips.mode = oneOf('wingtips.mode', t.mode, WINGTIP_MODES, d.wingtips.mode);
  d.wingtips.color = color('wingtips.color', t.color, d.wingtips.color);
  d.wingtips.color2 = color('wingtips.color2', t.color2, d.wingtips.color2);

  const tx = r.text ?? {};
  d.text.titles = text(tx.titles, 32, d.text.titles);
  d.text.titlesColor = color('text.titlesColor', tx.titlesColor, d.text.titlesColor);
  d.text.titlesFont = oneOf('text.titlesFont', tx.titlesFont, TITLE_FONTS, d.text.titlesFont);
  d.text.registration = text(tx.registration, 10, d.text.registration).toUpperCase();

  // A generated livery replaces existing logo layers; the app adds new ones as their images load.
  d.logos = [];
  const logos: PendingLogo[] = [];
  for (const l of Array.isArray(r.logos) ? r.logos.slice(0, 6) : []) {
    if (!l || typeof l.imageUrl !== 'string' || !/^https?:\/\//i.test(l.imageUrl)) {
      warnings.push('logos[].imageUrl');
      continue;
    }
    logos.push({
      name: text(l.name, 60, 'Logo') || 'Logo',
      url: l.imageUrl.trim(),
      placement: oneOf('logos[].placement', l.placement, LOGO_PLACEMENTS, 'fin'),
      size: number('logos[].size', l.size, R['logo.size'], 0.5),
      mirrorRight: flag('logos[].mirrorRight', l.mirrorRight, false),
    });
  }

  const sources = Array.isArray(r.sources) ? r.sources.filter((u: unknown) => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, 12) : [];
  return { design: d, logos, summary: text(r.summary, 600, ''), sources, warnings };
}
