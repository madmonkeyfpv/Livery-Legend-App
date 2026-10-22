// Builds the new livery package. Pure: takes encoded textures and thumbnails
// and returns a path -> bytes map rooted at the package folder. Nothing from
// the uploaded package is copied or modified.

import { joinPath, normPath, relativePath } from '../util/path';
import { encodeText } from '../util/text';

const FILETIME_EPOCH_OFFSET = 116444736000000000n;

/** Windows FILETIME (100 ns ticks since 1601-01-01 UTC). */
export function toFileTime(date: Date): bigint {
  return BigInt(date.getTime()) * 10000n + FILETIME_EPOCH_OFFSET;
}

export function slug(s: string, sep = '-'): string {
  const out = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, sep)
    .replace(new RegExp(`^\\${sep}+|\\${sep}+$`, 'g'), '');
  return out || 'livery';
}

export interface PackageNames {
  packageFolder: string;
  liveryId: string;
  aircraftFolder: string;
  textureFolder: string;
}

export function packageNames(creator: string, baseFolder: string, livery: string): PackageNames {
  const liveryId = slug(livery, '_');
  return {
    packageFolder: `${slug(creator)}-livery-${slug(baseFolder)}-${slug(livery)}`,
    liveryId,
    aircraftFolder: `${baseFolder}_${liveryId}`,
    textureFolder: `texture.${liveryId}`,
  };
}

/**
 * texture.cfg fallbacks for the livery: first the base aircraft's own texture
 * folder, then the base texture.cfg chain, each re-expressed relative to the
 * livery's texture folder.
 */
export function liveryFallbacks(baseTextureDir: string, baseFallbacks: string[], liveryTextureDir: string): string[] {
  const absolute = [normPath(baseTextureDir), ...baseFallbacks.map((f) => joinPath(baseTextureDir, f))];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of absolute) {
    const rel = relativePath(liveryTextureDir, a);
    if (!rel || seen.has(rel.toLowerCase())) continue;
    seen.add(rel.toLowerCase());
    out.push(rel);
  }
  return out;
}

export interface PackageInput {
  creator: string;
  liveryName: string;
  /** Base aircraft folder name under SimObjects/Airplanes. */
  baseFolder: string;
  /** Base aircraft texture directory (archive-relative), e.g. SimObjects/Airplanes/X/texture */
  baseTextureDir: string;
  baseFallbacks: string[];
  baseTitle: string;
  uiManufacturer: string;
  uiType: string;
  registration: string;
  /** Extra [FLTSIM.0] entries copied from the base (e.g. atc_id_enable). */
  extraFltsim?: [string, string][];
  /** Name of the base package (its Community folder name) for the dependency. */
  basePackageName?: string;
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  baseManifest?: any;
  textures: { name: string; dds: Uint8Array }[];
  thumbnail: Uint8Array;
  thumbnailSmall: Uint8Array;
  date: Date;
  demo: boolean;
}

export interface BuiltPackage {
  names: PackageNames;
  /** Paths relative to the package folder. */
  files: Map<string, Uint8Array>;
}

const q = (s: string) => `"${s.replace(/"/g, "'")}"`;

export function aircraftCfg(input: PackageInput, names: PackageNames): string {
  const title = `${input.baseTitle} ${input.liveryName}`.trim();
  const lines = [
    '[VERSION]',
    'major = 1',
    'minor = 0',
    '',
    '[VARIATION]',
    `base_container = ${q(`..\\${input.baseFolder}`)}`,
    '',
    '[FLTSIM.0]',
    `title = ${q(title)}`,
    `model = ""`,
    `texture = ${q(names.liveryId)}`,
    `ui_manufacturer = ${q(input.uiManufacturer)}`,
    `ui_type = ${q(input.uiType)}`,
    `ui_variation = ${q(input.liveryName)}`,
    `ui_createdby = ${q(input.creator)}`,
    `atc_id = ${q(input.registration)}`,
    ...(input.extraFltsim ?? []).map(([k, v]) => `${k} = ${/^-?\d+(\.\d+)?$/.test(v) ? v : q(v)}`),
    'isAirTraffic = 0',
    'isUserSelectable = 1',
    '',
  ];
  return lines.join('\r\n');
}

/** Base [FLTSIM] keys worth carrying into the livery so ATC/registration behaviour matches. */
export const COPIED_FLTSIM_KEYS = ['atc_id_enable', 'atc_type', 'atc_model', 'atc_heavy', 'ui_typerole'];

export function textureCfg(fallbacks: string[]): string {
  return ['[fltsim]', ...fallbacks.map((f, i) => `fallback.${i + 1}=${f}`), ''].join('\r\n');
}

export function manifestJson(input: PackageInput): string {
  const base = input.baseManifest ?? {};
  const depName: string | undefined = input.basePackageName || base.name || base.title;
  const manifest = {
    dependencies: depName ? [{ name: depName, package_version: base.package_version ?? '0.1.0' }] : [],
    content_type: 'LIVERY',
    title: `${input.baseTitle} ${input.liveryName}`.trim(),
    manufacturer: input.uiManufacturer,
    creator: input.creator,
    package_version: '1.0.0',
    minimum_game_version: base.minimum_game_version ?? '1.0.0',
    release_notes: { neutral: { LastUpdate: '', OlderHistory: '' } },
    liverycreator_build: { demo: input.demo },
  };
  return JSON.stringify(manifest, null, 2);
}

export function layoutJson(files: Map<string, Uint8Array>, date: Date): string {
  const ft = toFileTime(date).toString();
  const entries = [...files.keys()]
    .filter((p) => p !== 'layout.json' && p !== 'manifest.json')
    .sort((a, b) => a.localeCompare(b))
    .map((p) => `    {\n      "path": ${JSON.stringify(p)},\n      "size": ${files.get(p)!.length},\n      "date": ${ft}\n    }`);
  return `{\n  "content": [\n${entries.join(',\n')}\n  ]\n}\n`;
}

export function ddsSidecarJson(date: Date): string {
  return `{"Version":2,"SourceFileDate":${toFileTime(date).toString()},"Flags":["FL_BITMAP_COMPRESSION"]}`;
}

export function buildLiveryPackage(input: PackageInput): BuiltPackage {
  const names = packageNames(input.creator, input.baseFolder, input.liveryName);
  const acDir = `SimObjects/Airplanes/${names.aircraftFolder}`;
  const texDir = `${acDir}/${names.textureFolder}`;
  const files = new Map<string, Uint8Array>();
  files.set(`${acDir}/aircraft.cfg`, encodeText(aircraftCfg(input, names)));
  const fallbacks = liveryFallbacks(input.baseTextureDir, input.baseFallbacks, texDir);
  files.set(`${texDir}/texture.cfg`, encodeText(textureCfg(fallbacks)));
  for (const t of input.textures) {
    files.set(`${texDir}/${t.name}`, t.dds);
    files.set(`${texDir}/${t.name}.json`, encodeText(ddsSidecarJson(input.date)));
    files.set(`${texDir}/${t.name}.FLAGS`, encodeText('_DEFAULT=+NOMIPMAP'));
  }
  files.set(`${texDir}/thumbnail.JPG`, input.thumbnail);
  files.set(`${texDir}/thumbnail_small.JPG`, input.thumbnailSmall);
  files.set('layout.json', encodeText(layoutJson(files, input.date)));
  files.set('manifest.json', encodeText(manifestJson(input)));
  return { names, files };
}
