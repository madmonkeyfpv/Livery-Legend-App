// Optional per-aircraft refinements. Everything here has an automatic default;
// a profile only overrides what the geometry heuristics get wrong.

export type PartClass =
  | 'fuselage'
  | 'fin'
  | 'wing'
  | 'wingtip'
  | 'engine'
  | 'pylon'
  | 'gear'
  | 'noseDoor'
  | 'other';

export const PART_CLASSES: PartClass[] = [
  'fuselage',
  'fin',
  'wing',
  'wingtip',
  'engine',
  'pylon',
  'gear',
  'noseDoor',
  'other',
];

export interface AircraftProfile {
  /** Display name for the profile (aircraft type, never an operator). */
  name: string;
  /** Regexes (case-insensitive) tested against the aircraft folder and FLTSIM title. */
  match?: { folder?: string; title?: string };
  /** Merged-glTF root node name -> base-model anchor node name. */
  anchors?: Record<string, string>;
  /** Animation name -> frame (30 fps) to pose at, overriding the XML ANIM_DEFAULT. */
  animDefaults?: Record<string, number>;
  /** Node-name regex -> class. First match wins; checked before geometry. */
  nodeClasses?: Record<string, PartClass>;
  /** Texture file name (case-insensitive) -> class forced for the whole sheet. */
  sheetClasses?: Record<string, PartClass | 'skip'>;
  /** Placement in side-view units: L 0 nose..1 tail, Y 0 keel..1 crown, height in fuselage heights. */
  registration?: { L: number; Y: number; height: number };
  titles?: { L: number; Y: number; height: number };
  /** Default cheatline / window-line height (Y). */
  windowLineY?: number;
  notes?: string;
}

export function profileMatches(p: AircraftProfile, folder: string, title: string): boolean {
  if (!p.match) return false;
  const f = p.match.folder ? new RegExp(p.match.folder, 'i').test(folder) : true;
  const t = p.match.title ? new RegExp(p.match.title, 'i').test(title) : true;
  return f && t;
}

export function validateProfile(raw: unknown): AircraftProfile {
  if (!raw || typeof raw !== 'object') throw new Error('Profile must be a JSON object');
  const p = raw as AircraftProfile;
  if (typeof p.name !== 'string') throw new Error('Profile needs a "name"');
  for (const v of Object.values(p.nodeClasses ?? {})) {
    if (!PART_CLASSES.includes(v)) throw new Error(`Unknown class "${v}" in nodeClasses`);
  }
  for (const v of Object.values(p.sheetClasses ?? {})) {
    if (v !== 'skip' && !PART_CLASSES.includes(v)) throw new Error(`Unknown class "${v}" in sheetClasses`);
  }
  return p;
}
