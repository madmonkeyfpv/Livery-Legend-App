#!/usr/bin/env node
// Builds dist/LiveryLegend.exe: the app folder (with the built paint kit and lookup maps) packed inside a small
// Windows program. Needs only Windows' own C# compiler (.NET Framework 4, part of Windows 10 and 11).
//   npm run kit        (once: builds app/kit from the paint kit)
//   npm run exe
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { writeZip } from '../app/js/zip.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(ROOT, 'app');
if (!existsSync(path.join(app, 'kit', 'index.json'))) {
  console.error('app/kit is not built yet: run `npm run kit` first (see README).');
  process.exit(1);
}

const files = [];
const walk = (dir) => {
  for (const n of readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, n.name);
    if (n.isDirectory()) walk(f);
    else {
      const rel = path.relative(app, f).split(path.sep).join('/');
      // already-compressed files are stored; text is deflated
      files.push({ name: rel, data: new Uint8Array(readFileSync(f)), compress: /\.(html|js|css|json|svg|txt)$/i.test(rel) });
    }
  }
};
walk(app);
const zip = await writeZip(files);
const dist = path.join(ROOT, 'dist');
mkdirSync(dist, { recursive: true });
const zipPath = path.join(dist, 'app.zip');
writeFileSync(zipPath, new Uint8Array(await zip.arrayBuffer()));
console.log(`packed ${files.length} files, ${(statSync(zipPath).size / 1e6).toFixed(1)} MB`);

const csc = [
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
].find(existsSync);
if (!csc) { console.error('The .NET Framework 4 C# compiler (csc.exe) was not found; this step needs Windows.'); process.exit(1); }
const out = path.join(dist, 'LiveryLegend.exe');
const icon = path.join(ROOT, 'windows', 'LiveryLegend.ico');
execFileSync(csc, [
  '/nologo', '/target:winexe', '/optimize+', '/platform:anycpu',
  `/out:${out}`,
  `/resource:${zipPath},app.zip`,
  ...(existsSync(icon) ? [`/win32icon:${icon}`] : []),
  '/reference:System.IO.Compression.dll', '/reference:System.Windows.Forms.dll', '/reference:System.Net.dll',
  path.join(ROOT, 'windows', 'LiveryLegend.cs'),
], { stdio: 'inherit' });
console.log(`built ${path.relative(ROOT, out)} (${(statSync(out).size / 1e6).toFixed(1)} MB)`);
