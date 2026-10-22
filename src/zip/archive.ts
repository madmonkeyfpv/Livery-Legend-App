import { BlobReader, Uint8ArrayWriter, ZipReader, configure, type Entry } from '@zip.js/zip.js';
import { decodeText } from '../util/text';
import { normPath } from '../util/path';

/** Random-access source of files. Implemented over a zip (zip.js) or memory (tests). */
export interface FileSource {
  paths(): string[];
  size(path: string): number | undefined;
  read(path: string): Promise<Uint8Array>;
}

export class MemorySource implements FileSource {
  private files = new Map<string, Uint8Array>();
  constructor(files: Record<string, Uint8Array | string> = {}) {
    for (const [k, v] of Object.entries(files)) this.set(k, v);
  }
  set(path: string, data: Uint8Array | string): void {
    this.files.set(normPath(path), typeof data === 'string' ? new TextEncoder().encode(data) : data);
  }
  paths(): string[] {
    return [...this.files.keys()];
  }
  size(path: string): number | undefined {
    return this.files.get(path)?.length;
  }
  async read(path: string): Promise<Uint8Array> {
    const f = this.files.get(path);
    if (!f) throw new Error(`Not found: ${path}`);
    return f;
  }
}

/**
 * zip.js-backed source. Only the central directory is read up front; each entry
 * is inflated on demand from a Blob slice, so multi-GB zips never load whole.
 */
export class ZipSource implements FileSource {
  private constructor(private reader: ZipReader<unknown>, private entries: Map<string, Entry>) {}

  static async open(blob: Blob): Promise<ZipSource> {
    configure({ useWebWorkers: false });
    const reader = new ZipReader(new BlobReader(blob));
    const list = await reader.getEntries();
    const map = new Map<string, Entry>();
    for (const e of list) if (!e.directory) map.set(normPath(e.filename), e);
    return new ZipSource(reader, map);
  }
  paths(): string[] {
    return [...this.entries.keys()];
  }
  size(path: string): number | undefined {
    return this.entries.get(path)?.uncompressedSize;
  }
  async read(path: string): Promise<Uint8Array> {
    const e = this.entries.get(path);
    if (!e || !e.getData) throw new Error(`Not found in zip: ${path}`);
    return e.getData(new Uint8ArrayWriter());
  }
  async close(): Promise<void> {
    await this.reader.close();
  }
}

/**
 * Case-insensitive view of an uploaded package. `root` is the folder prefix that
 * holds `SimObjects` (users may zip the package folder itself or its contents).
 * All public paths are relative to `root`.
 */
export class Archive {
  readonly root: string;
  /** Name of the wrapping folder in the zip, if any (usually the package name). */
  readonly packageFolder: string | undefined;
  private index = new Map<string, string>();

  constructor(private src: FileSource) {
    const all = src.paths();
    let best: string | undefined;
    for (const p of all) {
      const m = /^(.*?)(?:^|\/)simobjects\/[^/]+\/[^/]+\/aircraft\.cfg$/i.exec(p);
      if (m) {
        const prefix = p.slice(0, p.toLowerCase().indexOf('simobjects/'));
        if (best === undefined || prefix.length < best.length) best = prefix;
      }
    }
    if (best === undefined) {
      const man = all.filter((p) => /(^|\/)manifest\.json$/i.test(p)).sort((a, b) => a.length - b.length)[0];
      best = man ? man.slice(0, man.length - 'manifest.json'.length) : '';
    }
    this.root = best;
    const segs = best.split('/').filter(Boolean);
    this.packageFolder = segs.length ? segs[segs.length - 1] : undefined;
    for (const p of all) {
      if (p.toLowerCase().startsWith(best.toLowerCase())) this.index.set(p.slice(best.length).toLowerCase(), p);
    }
  }

  /** All files under the root, relative paths with original case. */
  list(prefix = ''): string[] {
    const pre = normPath(prefix).toLowerCase();
    const out: string[] = [];
    for (const [k, v] of this.index) {
      if (!pre || k.startsWith(pre + '/')) out.push(v.slice(this.root.length));
    }
    return out;
  }

  /** Actual relative path (original case) for a case-insensitive path, or undefined. */
  resolve(rel: string): string | undefined {
    const full = this.index.get(normPath(rel).toLowerCase());
    return full === undefined ? undefined : full.slice(this.root.length);
  }

  exists(rel: string): boolean {
    return this.resolve(rel) !== undefined;
  }

  size(rel: string): number | undefined {
    const full = this.index.get(normPath(rel).toLowerCase());
    return full === undefined ? undefined : this.src.size(full);
  }

  async read(rel: string): Promise<Uint8Array> {
    const full = this.index.get(normPath(rel).toLowerCase());
    if (full === undefined) throw new Error(`File not found in package: ${rel}`);
    return this.src.read(full);
  }

  async readText(rel: string): Promise<string> {
    return decodeText(await this.read(rel));
  }
}

export async function openZipArchive(blob: Blob): Promise<Archive> {
  return new Archive(await ZipSource.open(blob));
}
