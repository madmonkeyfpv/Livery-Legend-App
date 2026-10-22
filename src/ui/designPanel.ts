import {
  DESIGN_RANGES,
  type CheatStyle,
  type Design,
  type FinDesign,
  type LogoLayer,
  type LogoPlacement,
  type OptColor,
  type SwooshStyle,
  type TitleFont,
  type WingtipMode,
} from '../paint/design';
import { colorField } from './colorPicker';
import { checkbox, h, section, select, slider, textField } from './dom';

const pct = (v: number) => `${Math.round(v * 100)}%`;

export interface DesignPanelHooks {
  /** Fires after any edit. */
  onChange: () => void;
  /** Add a logo from a user-chosen image file. */
  addLogoFile: (file: File) => Promise<void>;
  /** Rebuild the panel (after the logo list changes). */
  rebuild: () => void;
}

/** Builds every design control. */
export function designPanel(d: Design, hooks: DesignPanelHooks): HTMLElement {
  const { onChange } = hooks;
  const R = DESIGN_RANGES;
  const range = (label: string, r: readonly [number, number], step: number, get: () => number, set: (v: number) => void, fmt = pct) =>
    slider(label, r[0], r[1], step, get, set, onChange, fmt);
  const col = <T extends object>(label: string, obj: T, key: keyof T) => {
    const o = obj as Record<keyof T, unknown>;
    return colorField({ label, get: () => String(o[key]), set: (v) => (o[key] = v), onChange });
  };
  const optCol = (label: string, c: OptColor) =>
    colorField({ label, get: () => c.hex, set: (v) => (c.hex = v), enabled: { get: () => c.on, set: (on) => (c.on = on) }, onChange });

  const f = d.fuselage, c = d.cheatline, s = d.swoosh, fin = d.fin, t = d.text;
  return h(
    'div',
    { class: 'design-panel' },
    section(
      'Fuselage',
      true,
      col('Base colour', f, 'base'),
      optCol('Belly colour', f.belly),
      range('Belly line', R['fuselage.bellyLine'], 0.01, () => f.bellyLine, (v) => (f.bellyLine = v)),
    ),
    section(
      'Cheatline',
      false,
      select<CheatStyle>('Style', [['none', 'None'], ['single', 'Single'], ['double', 'Double'], ['thickthin', 'Thick + thin']], () => c.style, (v) => (c.style = v), onChange),
      col('Colour 1', c, 'color1'),
      col('Colour 2', c, 'color2'),
      range('Height', R['cheatline.height'], 0.01, () => c.height, (v) => (c.height = v)),
      range('Thickness', R['cheatline.thickness'], 0.005, () => c.thickness, (v) => (c.thickness = v)),
    ),
    section(
      'Fuselage swoosh',
      false,
      select<SwooshStyle>('Style', [['none', 'None'], ['sweep', 'Sweep'], ['band', 'Band'], ['wave', 'Wave']], () => s.style, (v) => (s.style = v), onChange),
      col('Colour', s, 'color'),
      range('Start', R['swoosh.start'], 0.01, () => s.start, (v) => (s.start = v)),
      range('Height', R['swoosh.height'], 0.01, () => s.height, (v) => (s.height = v)),
      range('Rise', R['swoosh.rise'], 0.01, () => s.rise, (v) => (s.rise = v), (v) => v.toFixed(2)),
      range('Thickness', R['swoosh.thickness'], 0.01, () => s.thickness, (v) => (s.thickness = v)),
      checkbox('Continue up the tail fin', () => s.continueFin, (v) => (s.continueFin = v), onChange),
    ),
    section(
      'Tail fin',
      false,
      col('Fin colour', fin, 'color'),
      select<FinDesign>('Design', [['none', 'Plain'], ['split', 'Split'], ['stripe', 'Stripe'], ['diagonal', 'Diagonal'], ['swoosh', 'Swoosh']], () => fin.design, (v) => (fin.design = v), onChange),
      col('Design colour', fin, 'accent'),
      range('Position', R['fin.position'], 0.01, () => fin.position, (v) => (fin.position = v)),
      range('Size', R['fin.size'], 0.01, () => fin.size, (v) => (fin.size = v)),
    ),
    section('Engines', false, optCol('Cowling', d.engines.cowling), optCol('Pylon', d.engines.pylon)),
    section('Wings', false, optCol('Upper surface', d.wings.upper), optCol('Lower surface', d.wings.lower)),
    section(
      'Wingtips',
      false,
      select<WingtipMode>('Paint', [['off', 'Off'], ['one', 'One colour'], ['two', 'Two-tone (above / below)']], () => d.wingtips.mode, (v) => (d.wingtips.mode = v), onChange),
      col('Colour (above)', d.wingtips, 'color'),
      col('Colour (below)', d.wingtips, 'color2'),
    ),
    section(
      'Text',
      false,
      textField('Titles', () => t.titles, (v) => (t.titles = v), onChange, { maxlength: 32 }),
      col('Titles colour', t, 'titlesColor'),
      select<TitleFont>('Titles font', [['modern', 'Modern (heavy sans)'], ['classic', 'Classic (serif)'], ['italic', 'Italic sans']], () => t.titlesFont, (v) => (t.titlesFont = v), onChange),
      textField('Registration', () => t.registration, (v) => (t.registration = v.toUpperCase()), onChange, { maxlength: 10 }),
      h('p', { class: 'hint' }, 'Registration is painted on the rear fuselage (both sides) and its last two letters on the nose gear doors, in black or white automatically.'),
      checkbox('Also on top of the forward fuselage', () => t.regTop, (v) => (t.regTop = v), onChange),
    ),
    logosSection(d, hooks),
  );
}

function logosSection(d: Design, hooks: DesignPanelHooks): HTMLElement {
  const { onChange } = hooks;
  const R = DESIGN_RANGES;
  const file = h('input', { type: 'file', accept: 'image/png,image/svg+xml,image/jpeg,image/webp' }) as HTMLInputElement;
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (f) await hooks.addLogoFile(f);
    file.value = '';
  });
  const placements: [LogoPlacement, string][] = [['fin', 'Tail fin'], ['fuselage-fwd', 'Forward fuselage'], ['fuselage-aft', 'Rear fuselage'], ['nose', 'Nose']];
  const layer = (l: LogoLayer) => {
    const remove = h('button', { type: 'button', class: 'link' }, 'Remove');
    remove.addEventListener('click', () => {
      d.logos = d.logos.filter((x) => x !== l);
      hooks.rebuild();
      onChange();
    });
    return h(
      'div',
      { class: 'logo-layer' },
      h('div', { class: 'logo-head' }, checkbox(l.name, () => l.enabled, (v) => (l.enabled = v), onChange), remove),
      select<LogoPlacement>('Placement', placements, () => l.placement, (v) => (l.placement = v), onChange),
      slider('Size', R['logo.size'][0], R['logo.size'][1], 0.01, () => l.size, (v) => (l.size = v), onChange, pct),
      slider('Move along', R['logo.offset'][0], R['logo.offset'][1], 0.01, () => l.dx, (v) => (l.dx = v), onChange, (v) => v.toFixed(2)),
      slider('Move up', R['logo.offset'][0], R['logo.offset'][1], 0.01, () => l.dy, (v) => (l.dy = v), onChange, (v) => v.toFixed(2)),
      checkbox('Face forward on both sides (mirror on the right)', () => l.mirrorRight, (v) => (l.mirrorRight = v), onChange),
      l.source.startsWith('http') ? h('a', { class: 'hint', href: l.source, target: '_blank', rel: 'noopener noreferrer' }, 'Image source') : null,
    );
  };
  return section(
    'Logos',
    d.logos.length > 0,
    ...d.logos.map(layer),
    h('label', { class: 'field' }, h('span', {}, 'Add image'), file),
    h('p', { class: 'hint' }, 'PNG with transparency or SVG works best; a plain white background is removed automatically. Only use artwork you have the rights to.'),
  );
}
