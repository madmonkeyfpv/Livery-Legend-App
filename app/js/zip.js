// ZIP reading (lazy, from a Blob, ZIP64 aware) and writing (store or deflate).
import { crc32 } from './crc32.js';
import { inflate, deflate, concat } from './png.js';

const td = new TextDecoder('utf-8');

function decodeName(bytes, utf8) {
  if (utf8) return td.decode(bytes);
  // CP437 names are usually ASCII; try UTF-8 first, which is what most tools really write.
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return Array.from(bytes, (c) => String.fromCharCode(c)).join(''); }
}

async function readRange(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

/** Lists a ZIP's files. Each entry has name, size and read() -> Promise<Uint8Array>. */
export async function readZip(blob) {
  const size = blob.size;
  const tailLen = Math.min(size, 65557 + 20);
  const tail = await readRange(blob, size - tailLen, size);
  const tv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP file (no end record)');
  let count = tv.getUint16(eocd + 10, true);
  let cdSize = tv.getUint32(eocd + 12, true);
  let cdOff = tv.getUint32(eocd + 16, true);
  if (eocd >= 20 && tv.getUint32(eocd - 20, true) === 0x07064b50) {
    const z64 = Number(tv.getBigUint64(eocd - 20 + 8, true));
    const rec = await readRange(blob, z64, z64 + 56);
    const rv = new DataView(rec.buffer);
    if (rv.getUint32(0, true) === 0x06064b50) {
      count = Number(rv.getBigUint64(32, true));
      cdSize = Number(rv.getBigUint64(40, true));
      cdOff = Number(rv.getBigUint64(48, true));
    }
  }
  const cd = await readRange(blob, cdOff, cdOff + cdSize);
  const dv = new DataView(cd.buffer);
  const entries = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.length; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    let csize = dv.getUint32(p + 20, true);
    let usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    let lho = dv.getUint32(p + 42, true);
    const name = decodeName(cd.subarray(p + 46, p + 46 + nlen), flags & 0x800);
    let x = p + 46 + nlen;
    const xend = x + xlen;
    while (x + 4 <= xend) {
      const id = dv.getUint16(x, true), l = dv.getUint16(x + 2, true);
      if (id === 0x0001) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (lho === 0xffffffff) { lho = Number(dv.getBigUint64(q, true)); q += 8; }
      }
      x += 4 + l;
    }
    p = xend + clen;
    if (name.endsWith('/')) continue;
    const encrypted = flags & 1;
    entries.push({
      name, size: usize, compressedSize: csize, method, encrypted: !!encrypted,
      async read() {
        if (encrypted) throw new Error(name + ' is password protected');
        const lh = await readRange(blob, lho, lho + 30);
        const lv = new DataView(lh.buffer);
        if (lv.getUint32(0, true) !== 0x04034b50) throw new Error('Damaged ZIP entry ' + name);
        const start = lho + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
        const data = await readRange(blob, start, start + csize);
        if (method === 0) return data;
        if (method === 8) return inflate(data, 'deflate-raw');
        throw new Error(`${name} uses an unsupported ZIP compression (method ${method})`);
      },
    });
  }
  return entries;
}

export function isZip(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5) ;
}

const te = new TextEncoder();

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/**
 * Build a ZIP. files: [{ name, data: Uint8Array, compress?: boolean }]. Returns a Blob.
 * PNGs are best stored (already compressed); text is deflated.
 */
export async function writeZip(files, when = new Date()) {
  const { time, date } = dosDateTime(when);
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = te.encode(f.name);
    const crc = crc32(f.data);
    let body = f.data, method = 0;
    if (f.compress) {
      const z = await deflate(f.data, 'deflate-raw');
      if (z.length < f.data.length) { body = z; method = 8; }
    }
    const lh = new Uint8Array(30 + name.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    ch.set(name, 46);
    parts.push(lh, body);
    central.push(ch);
    offset += lh.length + body.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

export { concat };
