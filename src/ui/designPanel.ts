import type { CheatStyle, Design, FinDesign, OptColor, SwooshStyle, WingtipMode } from '../paint/design';
import { colorField } from './colorPicker';
import { checkbox, h, section, select, slider, textField } from './dom';

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Builds every design control. `onChange` fires after any edit. */
export function designPanel(d: Design, onChange: () => void): HTMLElement {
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
      slider('Belly line', 0.05, 0.6, 0.01, () => f.bellyLine, (v) => (f.bellyLine = v), onChange, pct),
    ),
    section(
      'Cheatline',
      false,
      select<CheatStyle>('Style', [['none', 'None'], ['single', 'Single'], ['double', 'Double'], ['thickthin', 'Thick + thin']], () => c.style, (v) => (c.style = v), onChange),
      col('Colour 1', c, 'color1'),
      col('Colour 2', c, 'color2'),
      slider('Height', 0.1, 0.95, 0.01, () => c.height, (v) => (c.height = v), onChange, pct),
      slider('Thickness', 0.01, 0.2, 0.005, () => c.thickness, (v) => (c.thickness = v), onChange, pct),
    ),
    section(
      'Fuselage swoosh',
      false,
      select<SwooshStyle>('Style', [['none', 'None'], ['sweep', 'Sweep'], ['band', 'Band'], ['wave', 'Wave']], () => s.style, (v) => (s.style = v), onChange),
      col('Colour', s, 'color'),
      slider('Start', 0.05, 0.85, 0.01, () => s.start, (v) => (s.start = v), onChange, pct),
      slider('Height', -0.2, 0.9, 0.01, () => s.height, (v) => (s.height = v), onChange, pct),
      slider('Rise', 0, 1.5, 0.01, () => s.rise, (v) => (s.rise = v), onChange),
      slider('Thickness', 0.05, 1, 0.01, () => s.thickness, (v) => (s.thickness = v), onChange, pct),
      checkbox('Continue up the tail fin', () => s.continueFin, (v) => (s.continueFin = v), onChange),
    ),
    section(
      'Tail fin',
      false,
      col('Fin colour', fin, 'color'),
      select<FinDesign>('Design', [['none', 'Plain'], ['split', 'Split'], ['stripe', 'Stripe'], ['diagonal', 'Diagonal'], ['swoosh', 'Swoosh']], () => fin.design, (v) => (fin.design = v), onChange),
      col('Design colour', fin, 'accent'),
      slider('Position', 0, 1, 0.01, () => fin.position, (v) => (fin.position = v), onChange, pct),
      slider('Size', 0.02, 0.8, 0.01, () => fin.size, (v) => (fin.size = v), onChange, pct),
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
      textField('Registration', () => t.registration, (v) => (t.registration = v.toUpperCase()), onChange, { maxlength: 10 }),
      h('p', { class: 'hint' }, 'Registration is painted on the rear fuselage (both sides) and its last two letters on the nose gear doors, in black or white automatically.'),
      checkbox('Also on top of the forward fuselage', () => t.regTop, (v) => (t.regTop = v), onChange),
    ),
  );
}
