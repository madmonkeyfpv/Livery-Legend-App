import { attr, childText, findAll, parseXml, walk } from '../parse/xml';
import { basename, stripExt } from '../util/path';

export interface ModelXmlInfo {
  /** LOD glTF files, highest detail first. */
  lods: { file: string; minSize: number }[];
  /** `<MergeModel>` glTF paths (relative to the XML's folder). */
  merges: string[];
  /** `<IncludeBase RelativeFile>` / `<Include RelativeFile>` paths. */
  includes: string[];
  /** ANIM_NAME (lower case) -> ANIM_DEFAULT in frames. */
  animDefaults: Map<string, number>;
}

export function parseModelXml(text: string, xmlPath = ''): ModelXmlInfo {
  const doc = parseXml(text);
  const lods = findAll(doc, 'LOD')
    .map((e) => ({ file: attr(e, 'ModelFile') ?? '', minSize: Number(attr(e, 'minSize') ?? 0) }))
    .filter((l) => l.file)
    .sort((a, b) => b.minSize - a.minSize);
  if (!lods.length && xmlPath) lods.push({ file: stripExt(basename(xmlPath)) + '.gltf', minSize: 0 });

  const merges: string[] = [];
  for (const e of findAll(doc, 'MergeModel')) {
    const f = attr(e, 'ModelFile') ?? attr(e, 'File') ?? attr(e, 'Path') ?? e.text.trim();
    if (f) merges.push(f);
  }

  const includes: string[] = [];
  for (const tag of ['IncludeBase', 'Include']) {
    for (const e of findAll(doc, tag)) {
      const f = attr(e, 'RelativeFile');
      if (f) includes.push(f);
    }
  }

  const animDefaults = new Map<string, number>();
  walk(doc, (e) => {
    const name = childText(e, 'ANIM_NAME');
    const def = childText(e, 'ANIM_DEFAULT');
    if (name && def !== undefined && def !== '' && Number.isFinite(Number(def))) {
      animDefaults.set(name.toLowerCase(), Number(def));
    }
  });
  return { lods, merges, includes, animDefaults };
}
