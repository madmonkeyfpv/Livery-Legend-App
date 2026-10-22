import type { Archive } from '../zip/archive';
import { CfgFile, parseCfg, readFallbacks, readFltSims, type FltSim } from '../parse/cfg';
import { parseModelXml } from './modelXml';
import { basename, dirname, joinPath } from '../util/path';

export interface AircraftEntry {
  /** e.g. "SimObjects/Airplanes/MyPlane" */
  folder: string;
  /** Folder name, e.g. "MyPlane" */
  name: string;
  title: string;
  manufacturer: string;
  type: string;
  cfg: CfgFile;
  fltsims: FltSim[];
}

/** Aircraft under SimObjects/Airplanes/*, excluding livery variations. */
export async function listAircraft(archive: Archive): Promise<AircraftEntry[]> {
  const out: AircraftEntry[] = [];
  for (const p of archive.list()) {
    const m = /^simobjects\/airplanes\/([^/]+)\/aircraft\.cfg$/i.exec(p);
    if (!m) continue;
    const cfg = parseCfg(await archive.readText(p));
    if (cfg.get('VARIATION', 'base_container')) continue;
    const fltsims = readFltSims(cfg);
    const first = fltsims[0];
    const pick = (k: string) => first?.entries.get(k) ?? cfg.get('GENERAL', k) ?? '';
    out.push({
      folder: dirname(p),
      name: m[1],
      title: first?.title || m[1],
      manufacturer: pick('ui_manufacturer'),
      type: pick('ui_type'),
      cfg,
      fltsims,
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

export interface ResolvedAircraft {
  entry: AircraftEntry;
  fltsim: FltSim | undefined;
  modelDir: string;
  textureDir: string;
  exteriorXml: string | undefined;
  mainGltf: string | undefined;
  mergeGltfs: string[];
  /** ANIM_NAME (lower case) -> frame, from the exterior XML and its includes. */
  animDefaults: Map<string, number>;
  /** Raw `fallback.N` values from the base texture.cfg, in order. */
  baseFallbacks: string[];
  /** Texture lookup directories in order: texture dir, then resolved fallbacks. */
  textureChain: string[];
  warnings: string[];
}

function folderFor(kind: 'model' | 'texture', v: string): string {
  return v ? `${kind}.${v}` : kind;
}

export async function resolveAircraft(archive: Archive, entry: AircraftEntry): Promise<ResolvedAircraft> {
  const warnings: string[] = [];
  const fltsim = entry.fltsims[0];
  let modelDir = joinPath(entry.folder, folderFor('model', fltsim?.model ?? ''));
  if (!archive.exists(`${modelDir}/model.cfg`)) modelDir = joinPath(entry.folder, 'model');
  let textureDir = joinPath(entry.folder, folderFor('texture', fltsim?.texture ?? ''));
  if (!archive.list(textureDir).length) textureDir = joinPath(entry.folder, 'texture');

  let exteriorXml: string | undefined;
  const modelCfgPath = `${modelDir}/model.cfg`;
  if (archive.exists(modelCfgPath)) {
    const mcfg = parseCfg(await archive.readText(modelCfgPath));
    const ext = mcfg.get('models', 'exterior') ?? mcfg.get('models', 'normal');
    if (ext) exteriorXml = archive.resolve(joinPath(modelDir, ext)) ?? joinPath(modelDir, ext);
  } else warnings.push(`No model.cfg found in ${modelDir}`);

  let mainGltf: string | undefined;
  const mergeGltfs: string[] = [];
  const animDefaults = new Map<string, number>();
  if (exteriorXml && archive.exists(exteriorXml)) {
    const info = parseModelXml(await archive.readText(exteriorXml), exteriorXml);
    const xmlDir = dirname(exteriorXml);
    const lod = info.lods.find((l) => archive.exists(joinPath(xmlDir, l.file)));
    if (lod) mainGltf = archive.resolve(joinPath(xmlDir, lod.file));
    else warnings.push('Exterior XML lists no LOD glTF that exists in the upload');
    for (const m of info.merges) {
      const p = archive.resolve(joinPath(xmlDir, m));
      if (p) mergeGltfs.push(p);
      else warnings.push(`Merged model not in upload: ${m}`);
    }
    await collectAnimDefaults(archive, exteriorXml, info, animDefaults, new Set());
  } else if (exteriorXml) warnings.push(`Exterior model XML not found: ${exteriorXml}`);

  let baseFallbacks: string[] = [];
  const texCfg = `${textureDir}/texture.cfg`;
  if (archive.exists(texCfg)) baseFallbacks = readFallbacks(parseCfg(await archive.readText(texCfg)));
  const textureChain = [textureDir, ...baseFallbacks.map((f) => joinPath(textureDir, f))];

  return {
    entry,
    fltsim,
    modelDir,
    textureDir,
    exteriorXml,
    mainGltf,
    mergeGltfs,
    animDefaults,
    baseFallbacks,
    textureChain,
    warnings,
  };
}

async function collectAnimDefaults(
  archive: Archive,
  path: string,
  info: ReturnType<typeof parseModelXml>,
  out: Map<string, number>,
  seen: Set<string>,
): Promise<void> {
  seen.add(path.toLowerCase());
  for (const [k, v] of info.animDefaults) if (!out.has(k)) out.set(k, v);
  for (const inc of info.includes) {
    const p = archive.resolve(joinPath(dirname(path), inc));
    if (!p || seen.has(p.toLowerCase())) continue;
    await collectAnimDefaults(archive, p, parseModelXml(await archive.readText(p)), out, seen);
  }
}

/** Find a texture file by name through a lookup chain (case-insensitive). */
export function findTexture(archive: Archive, chain: string[], fileName: string): string | undefined {
  const name = basename(fileName);
  for (const dir of chain) {
    const p = archive.resolve(joinPath(dir, name));
    if (p) return p;
  }
  return undefined;
}

export function isAlbedoName(fileName: string): boolean {
  return /_ALBD/i.test(fileName) && /\.dds$/i.test(fileName);
}
