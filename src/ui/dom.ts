type Child = Node | string | null | undefined | false;

/** Tiny element builder. Attributes set to `true` are set empty; false/undefined are skipped. */
export function h(tag: string, attrs: Record<string, string | number | boolean | undefined> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'hidden') (el as HTMLElement).hidden = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

export function section(title: string, open = false, ...children: Child[]): HTMLElement {
  const d = h('details', { class: 'section', open }, h('summary', {}, title), ...children);
  return d;
}

export function slider(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, onChange: () => void, fmt: (v: number) => string = (v) => v.toFixed(2)): HTMLElement {
  const input = h('input', { type: 'range', min, max, step }) as HTMLInputElement;
  const out = h('output', {});
  input.value = String(get());
  out.textContent = fmt(get());
  input.addEventListener('input', () => {
    set(Number(input.value));
    out.textContent = fmt(Number(input.value));
    onChange();
  });
  return h('label', { class: 'field slider' }, h('span', {}, label), input, out);
}

export function select<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void, onChange: () => void): HTMLElement {
  const sel = h('select', {}) as HTMLSelectElement;
  for (const [v, l] of options) sel.append(h('option', { value: v }, l));
  sel.value = get();
  sel.addEventListener('change', () => {
    set(sel.value as T);
    onChange();
  });
  return h('label', { class: 'field' }, h('span', {}, label), sel);
}

export function checkbox(label: string, get: () => boolean, set: (v: boolean) => void, onChange: () => void): HTMLElement {
  const c = h('input', { type: 'checkbox' }) as HTMLInputElement;
  c.checked = get();
  c.addEventListener('change', () => {
    set(c.checked);
    onChange();
  });
  return h('label', { class: 'field check' }, c, h('span', {}, label));
}

export function textField(label: string, get: () => string, set: (v: string) => void, onChange: () => void, attrs: Record<string, string | number> = {}): HTMLElement {
  const i = h('input', { type: 'text', ...attrs }) as HTMLInputElement;
  i.value = get();
  i.addEventListener('input', () => {
    set(i.value);
    onChange();
  });
  return h('label', { class: 'field' }, h('span', {}, label), i);
}
