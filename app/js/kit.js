// The NVAN A320 paint kit: sheets, their areas, and lazy access to the template layers.
import { decodePNG } from './png.js';

export const SIZE = 4096;

// Areas use the numbers of the kit's aircraft picture. Rects are [x, y, w, h] in 4096 px.
export const SHEETS = [
  {
    id: 'a320_fuselage', label: 'Fuselage', numbers: '1–5',
    match: /fus|fuse|body|hull|cabin/i,
    areas: [
      { n: 1, name: 'Left side, front', rect: [0, 0, 4096, 922] },
      { n: 2, name: 'Left side, rear', rect: [0, 922, 4096, 921] },
      { n: 3, name: 'Right side, front', rect: [0, 1843, 4096, 922] },
      { n: 4, name: 'Right side, rear', rect: [0, 2765, 4096, 921] },
      { n: 5, name: 'Belly fairing', rect: [0, 3686, 2460, 410] },
    ],
    registration: [[960, 1418, 368, 72], [2960, 3268, 368, 72]],
  },
  {
    id: 'a320_tail', label: 'Tail', numbers: '13–16',
    match: /tail|fin|stab|empennage|rudder|vtp|htp|elevator/i,
    areas: [
      { n: 13, name: 'Tail fin, left side', rect: [0, 400, 2048, 1700] },
      { n: 14, name: 'Tail fin, right side', rect: [2048, 400, 2048, 1700] },
      { n: 15, name: 'Left tailplane', rect: [0, 2100, 2048, 1996] },
      { n: 16, name: 'Right tailplane', rect: [2048, 2100, 2048, 1996] },
    ],
  },
  {
    id: 'a320_wings', label: 'Wings', numbers: '6–12',
    match: /wing|aile|flap|sharklet|winglet/i,
    areas: [
      { n: 6, name: 'Left wing, top', rect: [0, 0, 2048, 1150] },
      { n: 8, name: 'Right wing, top', rect: [2048, 0, 2048, 1150] },
      { n: 7, name: 'Left wing, underside', rect: [0, 1150, 2048, 1200] },
      { n: 9, name: 'Right wing, underside', rect: [2048, 1150, 2048, 1200] },
      { n: 10, name: 'Flap track fairings', rect: [0, 2350, 2500, 750] },
      { n: 11, name: 'Left wingtip', rect: [0, 3070, 2048, 1026] },
      { n: 12, name: 'Right wingtip', rect: [2048, 3070, 2048, 1026] },
    ],
    registration: [[1300, 1900, 400, 240]],
  },
  {
    id: 'a320_engines_cfm', label: 'Engines CFM', numbers: '17–19', engine: 'CFM56 (A320ceo)',
    match: /cfm|cfm56/i,
    areas: [
      { n: 17, name: 'Left engine', rect: [0, 0, 4096, 1229] },
      { n: 18, name: 'Right engine', rect: [0, 1229, 4096, 1229] },
      { n: 19, name: 'Engine pylon', rect: [0, 3072, 2048, 1024] },
    ],
  },
  {
    id: 'a320_engines_iae', label: 'Engines IAE', numbers: '17–19', engine: 'IAE V2500 (A320ceo)',
    match: /iae|v2500|v25\d\d|v2527/i,
    areas: [
      { n: 17, name: 'Left engine', rect: [0, 0, 4096, 1229] },
      { n: 18, name: 'Right engine', rect: [0, 1229, 4096, 1229] },
      { n: 19, name: 'Engine pylon', rect: [0, 3072, 2048, 1024] },
    ],
  },
  {
    id: 'a320_engines_leap', label: 'Engines LEAP', numbers: '17–19', engine: 'CFM LEAP-1A (A320neo)',
    match: /leap|neo|1a/i,
    areas: [
      { n: 17, name: 'Left engine', rect: [0, 0, 4096, 1229] },
      { n: 18, name: 'Right engine', rect: [0, 1229, 4096, 1229] },
      { n: 19, name: 'Engine pylon', rect: [0, 3072, 2048, 1024] },
    ],
  },
];

export const sheetById = (id) => SHEETS.find((s) => s.id === id);

export function areaAt(sheet, x, y) {
  for (const a of sheet.areas) {
    const [ax, ay, aw, ah] = a.rect;
    if (x >= ax && x < ax + aw && y >= ay && y < ay + ah) return a;
  }
  return null;
}

/**
 * loader(fileName) -> Promise<Uint8Array> of a file in the kit folder.
 * Layers are decoded on demand and only the current sheet's layers are kept.
 */
export function createKit(loader) {
  let index = null;
  let cacheSheet = null;
  const cache = new Map();
  const kit = {
    async index() {
      if (!index) index = JSON.parse(new TextDecoder().decode(await loader('index.json')));
      return index;
    },
    /** kind: white | details | zones | g-names | g-outlines | g-keep | g-shading | sig */
    async layer(sheet, kind) {
      if (cacheSheet !== sheet) { cache.clear(); cacheSheet = sheet; }
      const key = kind;
      if (!cache.has(key)) cache.set(key, loader(`${sheet}.${kind}.png`).then(decodePNG));
      return cache.get(key);
    },
    async sig(sheet) {
      return decodePNG(await loader(`${sheet}.sig.png`));
    },
    release() { cache.clear(); cacheSheet = null; },
    markingComponents: new Map(),
    keepComponents: new Map(),
  };
  return kit;
}
