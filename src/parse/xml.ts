// Small, tolerant XML parser for MSFS model and behaviour XML. MSFS files are
// not always well-formed (stray `<` in RPN code, mismatched closing tags), so
// this never throws: unknown constructs become text and unbalanced end tags
// close back to the nearest matching element.

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function parseXml(src: string): XmlElement {
  const doc: XmlElement = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlElement[] = [doc];
  const top = () => stack[stack.length - 1];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      top().text += decodeEntities(src.slice(i));
      break;
    }
    if (lt > i) top().text += decodeEntities(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      top().text += src.slice(lt + 9, end < 0 ? n : end);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      const end = src.indexOf('>', lt);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt);
      const name = src.slice(lt + 2, end < 0 ? n : end).trim().toLowerCase();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name.toLowerCase() === name) {
          stack.length = k;
          break;
        }
      }
      i = end < 0 ? n : end + 1;
      continue;
    }
    const nameMatch = /^<([A-Za-z_][\w.:-]*)/.exec(src.slice(lt, lt + 200));
    if (!nameMatch) {
      // Not a tag (e.g. "a < b" in script) - keep as text.
      top().text += '<';
      i = lt + 1;
      continue;
    }
    const el: XmlElement = { name: nameMatch[1], attrs: {}, children: [], text: '' };
    let j = lt + nameMatch[0].length;
    let selfClose = false;
    while (j < n) {
      while (j < n && /\s/.test(src[j])) j++;
      if (src[j] === '>') {
        j++;
        break;
      }
      if (src[j] === '/' && src[j + 1] === '>') {
        selfClose = true;
        j += 2;
        break;
      }
      const am = /^([^\s=/>]+)\s*(?:=\s*("([^"]*)"|'([^']*)'|[^\s>]+))?/.exec(src.slice(j, j + 4096));
      if (!am) {
        j++;
        continue;
      }
      const raw = am[3] ?? am[4] ?? am[2] ?? '';
      el.attrs[am[1]] = decodeEntities(raw);
      j += am[0].length;
    }
    top().children.push(el);
    if (!selfClose) stack.push(el);
    i = j;
  }
  return doc;
}

export function attr(el: XmlElement, name: string): string | undefined {
  const n = name.toLowerCase();
  for (const k of Object.keys(el.attrs)) if (k.toLowerCase() === n) return el.attrs[k];
  return undefined;
}

/** All descendant elements (depth-first) whose name matches case-insensitively. */
export function findAll(el: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  const n = name.toLowerCase();
  for (const c of el.children) {
    if (c.name.toLowerCase() === n) out.push(c);
    findAll(c, name, out);
  }
  return out;
}

export function walk(el: XmlElement, fn: (e: XmlElement) => void): void {
  fn(el);
  for (const c of el.children) walk(c, fn);
}

export function childText(el: XmlElement, name: string): string | undefined {
  const n = name.toLowerCase();
  const c = el.children.find((x) => x.name.toLowerCase() === n);
  return c ? c.text.trim() : undefined;
}
