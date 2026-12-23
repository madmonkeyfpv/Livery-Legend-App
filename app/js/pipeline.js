// One picture in, one spec-ready sheet out: decode, size, recognise, orient, repair.
import { SIZE, sheetById } from './kit.js';
import { decodeAny } from './decode.js';
import { identify, reorient, resample, processSheet, ORIENTATIONS } from './convert.js';

/**
 * Prepares a picture for conversion: decodes it and works out which sheet it is.
 * Returns { image (RGBA 4096², template orientation), sheetId, notes, source: {width, height}, identity }.
 * forceSheet: a sheet id the user picked, skipping recognition.
 */
export async function prepare(name, bytes, kit, { forceSheet = null, forceOrientation = null } = {}, progress = () => {}) {
  const notes = [];
  progress('Opening');
  let img = await decodeAny(name, bytes, (n) => notes.push(n));
  const source = { width: img.width, height: img.height };
  const ratio = img.width / img.height;
  if (Math.abs(ratio - 1) > 0.02) {
    notes.push({ code: 'aspect', level: 'warn', text: `Picture is ${img.width} × ${img.height}, not square: stretched to 4096 × 4096` });
  }
  if (img.width !== SIZE || img.height !== SIZE) {
    progress('Resizing');
    const big = img.width > SIZE || img.height > SIZE;
    img = resample(img, SIZE);
    notes.push({ code: 'resize', text: `${big ? 'Reduced' : 'Enlarged'} from ${source.width} × ${source.height} to 4096 × 4096` });
  }
  const index = await kit.index();
  progress('Recognising the sheet');
  let identity;
  if (forceSheet) {
    identity = { id: forceSheet, orientation: forceOrientation || 'none', confidence: 'user', notes: [] };
  } else {
    identity = identify(img, name, index);
    if (forceOrientation) identity.orientation = forceOrientation;
  }
  for (const t of identity.notes || []) notes.push({ code: 'identify', text: t });
  if (identity.id && identity.orientation && identity.orientation !== 'none') img = reorient(img, identity.orientation);
  return { image: img, sheetId: identity.id, notes, source, identity: { id: identity.id, orientation: identity.orientation, confidence: identity.confidence } };
}

/** Full conversion of a prepared picture. Returns { rgb, report }. */
export async function convertPrepared(prep, kit, options, progress = () => {}) {
  const sharpen = prep.source.width !== SIZE || prep.source.height !== SIZE;
  const res = await processSheet(prep.image, prep.sheetId, kit, { ...options, forceDetails: sharpen && options.restoreDetails !== false }, progress);
  res.report.fixes.unshift(...prep.notes.filter((n) => n.level !== 'warn').map((n) => ({ code: n.code, text: n.text })));
  res.report.warnings.unshift(...prep.notes.filter((n) => n.level === 'warn').map((n) => ({ code: n.code, text: n.text })));
  return res;
}

export { ORIENTATIONS, sheetById };
