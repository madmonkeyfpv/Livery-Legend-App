import { describe, expect, it } from 'vitest';
import { applyAiLivery } from '../src/ai/apply';
import { LIVERY_TOOL_SCHEMA } from '../src/ai/schema';
import { defaultDesign } from '../src/paint/design';
import { contentBounds, keyOutBackground } from '../src/paint/logos';
import { logoPlacement } from '../src/paint/art';
import { isAllowedOrigin, isImageContentType, parseDesignRequest, validateImageUrl } from '../worker/src/guards';
import type { SideFrame } from '../src/paint/frame';

const sample = {
  summary: 'Retro 1960s scheme.',
  sources: ['https://example.org/a', 'javascript:alert(1)'],
  fuselage: { base: '#FFFFFF', bellyOn: true, belly: 'bbb', bellyLine: 0.9 },
  cheatline: { style: 'single', color1: '#0b2a5b', color2: 'navy', height: 0.6, thickness: 0.07 },
  swoosh: { style: 'none', color: '#000000', start: 0.5, height: 0.2, rise: 0.5, thickness: 0.3, continueFin: false },
  fin: { color: '#0b2a5b', design: 'zigzag', accent: '#c9a227', position: 0.5, size: 0.2 },
  engines: { cowlingOn: true, cowling: '#c0c0c0', pylonOn: false, pylon: '#c0c0c0' },
  wings: { upperOn: false, upper: '#cccccc', lowerOn: false, lower: '#cccccc' },
  wingtips: { mode: 'off', color: '#ffffff', color2: '#ffffff' },
  text: { titles: 'RETRO AIR', titlesColor: '#0b2a5b', titlesFont: 'classic', registration: 'g-abcd' },
  logos: [
    { name: 'Fin emblem', imageUrl: 'https://upload.wikimedia.org/x.svg', placement: 'fin', size: 0.6, mirrorRight: true },
    { name: 'Bad', imageUrl: 'ftp://x', placement: 'fin', size: 0.6, mirrorRight: true },
  ],
};

describe('applyAiLivery', () => {
  it('applies valid fields, clamps numbers and normalises colours', () => {
    const r = applyAiLivery(defaultDesign(), sample);
    expect(r.design.fuselage.belly.hex).toBe('#bbbbbb');
    expect(r.design.fuselage.bellyLine).toBe(0.6); // clamped
    expect(r.design.cheatline.style).toBe('single');
    expect(r.design.cheatline.color1).toBe('#0b2a5b');
    expect(r.design.text.titlesFont).toBe('classic');
    expect(r.design.text.registration).toBe('G-ABCD');
    expect(r.design.logos).toEqual([]);
    expect(r.logos).toHaveLength(1);
    expect(r.logos[0]).toMatchObject({ placement: 'fin', mirrorRight: true, url: 'https://upload.wikimedia.org/x.svg' });
    expect(r.sources).toEqual(['https://example.org/a']);
  });

  it('keeps the previous value for invalid fields and reports them', () => {
    const base = defaultDesign();
    const r = applyAiLivery(base, sample);
    expect(r.design.cheatline.color2).toBe(base.cheatline.color2);
    expect(r.design.fin.design).toBe(base.fin.design);
    expect(r.warnings).toEqual(expect.arrayContaining(['cheatline.color2', 'fin.design', 'logos[].imageUrl']));
  });

  it('never throws on garbage and does not mutate the base', () => {
    const base = defaultDesign();
    const snapshot = JSON.stringify(base);
    for (const junk of [null, 42, 'x', [], { fuselage: 'nope', logos: 'nope' }]) {
      expect(() => applyAiLivery(base, junk)).not.toThrow();
    }
    expect(JSON.stringify(base)).toBe(snapshot);
  });
});

describe('tool schema', () => {
  it('is valid for strict tool use (every object closed and fully required)', () => {
    const walk = (node: Record<string, unknown>) => {
      if (node.type === 'object') {
        expect(node.additionalProperties).toBe(false);
        expect(node.required).toEqual(Object.keys(node.properties as object));
        for (const v of Object.values(node.properties as object)) walk(v);
      }
      if (node.type === 'array') walk(node.items as Record<string, unknown>);
    };
    walk(LIVERY_TOOL_SCHEMA as unknown as Record<string, unknown>);
  });
  it('round-trips through applyAiLivery field names', () => {
    const r = applyAiLivery(defaultDesign(), sample);
    // Every top-level design section in the schema is consumed.
    const keys = Object.keys(LIVERY_TOOL_SCHEMA.properties).filter((k) => !['summary', 'sources', 'logos'].includes(k));
    for (const k of keys) expect(r.design).toHaveProperty(k);
  });
});

describe('proxy guards', () => {
  it('checks origins', () => {
    expect(isAllowedOrigin('https://a.github.io', 'https://a.github.io, http://localhost:5173')).toBe(true);
    expect(isAllowedOrigin('https://evil.example', 'https://a.github.io')).toBe(false);
    expect(isAllowedOrigin(null, 'https://a.github.io')).toBe(false);
    expect(isAllowedOrigin(null, '*')).toBe(true);
  });
  it('only proxies public http(s) image URLs', () => {
    expect(validateImageUrl('https://upload.wikimedia.org/a.png')).not.toBeNull();
    for (const bad of ['file:///etc/passwd', 'http://localhost/x.png', 'http://127.0.0.1/x', 'http://[::1]/x', 'https://user:pw@host.com/x', 'http://intranet/x', 'https://a.b:8080/x', 'not a url', null]) {
      expect(validateImageUrl(bad)).toBeNull();
    }
    expect(isImageContentType('image/svg+xml; charset=utf-8')).toBe(true);
    expect(isImageContentType('text/html')).toBe(false);
  });
  it('validates design requests', () => {
    expect(parseDesignRequest({})).toBe('Missing prompt');
    expect(parseDesignRequest({ prompt: 'x'.repeat(1001) })).toMatch(/longer/);
    expect(parseDesignRequest({ prompt: ' retro ', aircraft: { type: 'A320', extra: 1 } })).toEqual({
      prompt: 'retro',
      aircraft: { title: '', manufacturer: '', type: 'A320' },
    });
  });
});

describe('logo images', () => {
  const img = (w: number, h: number, fill: number[]) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) d.set(fill, i * 4);
    return d;
  };
  it('keys out a white background connected to the border but keeps enclosed white', () => {
    const w = 7, h = 7;
    const d = img(w, h, [255, 255, 255, 255]);
    // Blue ring with a white centre.
    for (let y = 1; y < 6; y++) for (let x = 1; x < 6; x++) if (x === 1 || x === 5 || y === 1 || y === 5) d.set([0, 0, 200, 255], (y * w + x) * 4);
    expect(keyOutBackground(d, w, h)).toBe(true);
    expect(d[3]).toBe(0);
    expect(d[(3 * w + 3) * 4 + 3]).toBe(255); // enclosed white kept
    expect(d[(1 * w + 1) * 4 + 3]).toBe(255); // ring kept
    expect(contentBounds(d, w, h)).toEqual({ x: 1, y: 1, w: 5, h: 5 });
  });
  it('leaves images that already have transparency or a dark background alone', () => {
    const t = img(4, 4, [255, 255, 255, 0]);
    expect(keyOutBackground(t, 4, 4)).toBe(false);
    const dark = img(4, 4, [10, 10, 10, 255]);
    expect(keyOutBackground(dark, 4, 4)).toBe(false);
  });
  it('places fin logos on the fin and skips them without one', () => {
    const f = { length: 40, H: 4, fin: { vTop: 10, leRoot: 30, teRoot: 38, leTop: 36, teTop: 39 } } as unknown as SideFrame;
    const layer = { id: 'a', name: 'x', source: 'upload', enabled: true, placement: 'fin' as const, size: 0.5, dx: 0, dy: 0, mirrorRight: true };
    const p = logoPlacement(f, layer)!;
    expect(p.v).toBeCloseTo(7);
    expect(p.s).toBeGreaterThan(33);
    expect(p.s).toBeLessThan(38.5);
    expect(p.height).toBeCloseTo(3);
    expect(logoPlacement({ ...f, fin: null }, layer)).toBeNull();
  });
});
