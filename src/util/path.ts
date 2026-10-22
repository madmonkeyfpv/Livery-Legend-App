// Path helpers for archive paths. All paths use forward slashes and are
// relative to the archive (or package) root. MSFS is Windows-based, so
// lookups elsewhere are case-insensitive; these helpers preserve case.

export function normPath(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else out.push('..');
    } else out.push(part);
  }
  return out.join('/');
}

export function dirname(p: string): string {
  const n = normPath(p);
  const i = n.lastIndexOf('/');
  return i < 0 ? '' : n.slice(0, i);
}

export function basename(p: string): string {
  const n = p.replace(/\\/g, '/');
  const i = n.lastIndexOf('/');
  return i < 0 ? n : n.slice(i + 1);
}

/** Resolve `rel` (which may use backslashes and `..`) against directory `dir`. */
export function joinPath(dir: string, rel: string): string {
  const r = rel.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(r) || r.startsWith('/')) return normPath(r);
  return normPath(dir ? `${dir}/${r}` : r);
}

/** Relative path from directory `fromDir` to `to`, using backslashes as MSFS cfg files do. */
export function relativePath(fromDir: string, to: string, sep = '\\'): string {
  const a = normPath(fromDir).split('/').filter(Boolean);
  const b = normPath(to).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  const ups = a.slice(i).map(() => '..');
  return [...ups, ...b.slice(i)].join(sep);
}

export function stripExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i <= 0 ? name : name.slice(0, i);
}
