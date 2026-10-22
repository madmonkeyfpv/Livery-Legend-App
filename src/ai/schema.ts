// The JSON contract between the AI proxy (worker/) and the app. The worker
// uses LIVERY_TOOL_SCHEMA as a strict tool schema; the app validates whatever
// comes back with applyAiLivery (src/ai/apply.ts). No DOM or SDK imports here:
// both builds import this file.

import {
  CHEAT_STYLES,
  FIN_DESIGNS,
  LOGO_PLACEMENTS,
  SWOOSH_STYLES,
  TITLE_FONTS,
  WINGTIP_MODES,
} from '../paint/design';

const hex = { type: 'string', description: 'Colour as #rrggbb' } as const;
const num = (description: string) => ({ type: 'number', description }) as const;
const bool = (description: string) => ({ type: 'boolean', description }) as const;
const str = (description: string) => ({ type: 'string', description }) as const;
const enumOf = (values: readonly string[], description: string) => ({ type: 'string', enum: [...values], description });

function obj(properties: Record<string, unknown>, description?: string) {
  return { type: 'object', description, properties, required: Object.keys(properties), additionalProperties: false };
}

export const LIVERY_TOOL_SCHEMA = obj({
  summary: str('One or two sentences describing the livery you designed and how closely it matches the real one.'),
  sources: { type: 'array', items: { type: 'string' }, description: 'URLs of the pages you used as references.' },
  fuselage: obj({
    base: hex,
    bellyOn: bool('Whether the lower fuselage has its own colour.'),
    belly: hex,
    bellyLine: num('Height of the belly colour boundary, 0 keel .. 1 crown (0.05-0.6).'),
  }),
  cheatline: obj({
    style: enumOf(CHEAT_STYLES, 'Horizontal stripe(s) along the fuselage.'),
    color1: hex,
    color2: hex,
    height: num('Centre height of the cheatline, 0 keel .. 1 crown; the window line is about 0.6 (0.1-0.95).'),
    thickness: num('Stripe thickness as a fraction of fuselage height (0.01-0.2).'),
  }),
  swoosh: obj({
    style: enumOf(SWOOSH_STYLES, 'A curved band on the rear fuselage.'),
    color: hex,
    start: num('Where it starts along the fuselage, 0 nose .. 1 tail (0.05-0.85).'),
    height: num('Height where it starts, 0 keel .. 1 crown (-0.2-0.9).'),
    rise: num('How far it rises towards the tail (0-1.5).'),
    thickness: num('Band thickness as a fraction of fuselage height (0.05-1).'),
    continueFin: bool('Whether it continues up the tail fin.'),
  }),
  fin: obj({
    color: hex,
    design: enumOf(FIN_DESIGNS, 'Extra shape painted on the fin in the accent colour.'),
    accent: hex,
    position: num('Position of the fin design, 0 root .. 1 tip (0-1).'),
    size: num('Size of the fin design (0.02-0.8).'),
  }),
  engines: obj({ cowlingOn: bool('Paint the engine cowlings.'), cowling: hex, pylonOn: bool('Paint the pylons.'), pylon: hex }),
  wings: obj({ upperOn: bool('Paint the upper wing surface.'), upper: hex, lowerOn: bool('Paint the lower wing surface.'), lower: hex }),
  wingtips: obj({ mode: enumOf(WINGTIP_MODES, 'Wingtip/winglet paint.'), color: hex, color2: hex }),
  text: obj({
    titles: str('Fuselage titles exactly as painted (may be empty).'),
    titlesColor: hex,
    titlesFont: enumOf(TITLE_FONTS, 'modern = heavy sans, classic = serif, italic = slanted sans.'),
    registration: str('Registration to paint, e.g. a real one used by this operator on this type.'),
  }),
  logos: {
    type: 'array',
    description: 'Logos/emblems to paint. Each needs a direct image URL (PNG with transparency or SVG preferred).',
    items: obj({
      name: str('What the logo is.'),
      imageUrl: str('Direct URL of the image file itself (not a web page).'),
      placement: enumOf(LOGO_PLACEMENTS, 'Where it goes on the aircraft.'),
      size: num('Height: fraction of fin height for the fin, of fuselage height elsewhere (0.05-1.2).'),
      mirrorRight: bool('True for directional emblems that should face forward on both sides; false for lettering.'),
    }),
  },
});

export interface AiLogo {
  name: string;
  imageUrl: string;
  placement: string;
  size: number;
  mirrorRight: boolean;
}

/** Shape of the submit_livery tool input (before validation). */
export interface AiLivery {
  summary: string;
  sources: string[];
  fuselage: { base: string; bellyOn: boolean; belly: string; bellyLine: number };
  cheatline: { style: string; color1: string; color2: string; height: number; thickness: number };
  swoosh: { style: string; color: string; start: number; height: number; rise: number; thickness: number; continueFin: boolean };
  fin: { color: string; design: string; accent: string; position: number; size: number };
  engines: { cowlingOn: boolean; cowling: string; pylonOn: boolean; pylon: string };
  wings: { upperOn: boolean; upper: string; lowerOn: boolean; lower: string };
  wingtips: { mode: string; color: string; color2: string };
  text: { titles: string; titlesColor: string; titlesFont: string; registration: string };
  logos: AiLogo[];
}

export interface AiRequest {
  prompt: string;
  aircraft?: { title?: string; manufacturer?: string; type?: string };
}
