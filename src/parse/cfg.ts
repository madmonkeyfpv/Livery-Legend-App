// Parser for MSFS .cfg files (INI-like): aircraft.cfg, model.cfg, texture.cfg.
// Section and key names are case-insensitive; values have quotes and trailing
// comments (`;` or `//` outside quotes) removed.

export interface CfgSection {
  name: string;
  entries: Map<string, string>;
}

export class CfgFile {
  constructor(readonly sections: CfgSection[]) {}

  section(name: string): CfgSection | undefined {
    const n = name.toLowerCase();
    return this.sections.find((s) => s.name.toLowerCase() === n);
  }

  get(section: string, key: string): string | undefined {
    return this.section(section)?.entries.get(key.toLowerCase());
  }

  sectionsMatching(re: RegExp): CfgSection[] {
    return this.sections.filter((s) => re.test(s.name));
  }
}

export function stripComment(line: string): string {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (!inQuote && (c === ';' || (c === '/' && line[i + 1] === '/'))) return line.slice(0, i);
  }
  return line;
}

export function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1);
  return t;
}

export function parseCfg(text: string): CfgFile {
  const sections: CfgSection[] = [];
  let current: CfgSection | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    const sec = /^\[([^\]]+)\]/.exec(line);
    if (sec) {
      const name = sec[1].trim();
      current = sections.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (!current) {
        current = { name, entries: new Map() };
        sections.push(current);
      }
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0 || !current) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    current.entries.set(key, unquote(line.slice(eq + 1)));
  }
  return new CfgFile(sections);
}

export interface FltSim {
  index: number;
  section: string;
  title: string;
  model: string;
  texture: string;
  entries: Map<string, string>;
}

export function readFltSims(cfg: CfgFile): FltSim[] {
  return cfg
    .sectionsMatching(/^fltsim\.\d+$/i)
    .map((s) => ({
      index: Number(s.name.split('.')[1]),
      section: s.name,
      title: s.entries.get('title') ?? '',
      model: s.entries.get('model') ?? '',
      texture: s.entries.get('texture') ?? '',
      entries: s.entries,
    }))
    .sort((a, b) => a.index - b.index);
}

/** `[fltsim] fallback.N` entries in numeric order. */
export function readFallbacks(cfg: CfgFile): string[] {
  const sec = cfg.section('fltsim');
  if (!sec) return [];
  return [...sec.entries]
    .filter(([k]) => /^fallback\.\d+$/.test(k))
    .sort((a, b) => Number(a[0].split('.')[1]) - Number(b[0].split('.')[1]))
    .map(([, v]) => v)
    .filter(Boolean);
}
