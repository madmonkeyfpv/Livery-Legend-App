// Merged glTF parts hang on base-model anchor nodes whose names differ, e.g.
// "Engine_Blades_L_IAE" -> "Engine_IAE_Blades_L". A per-aircraft profile can
// give the mapping; otherwise we guess by token similarity.

const SYNONYMS: Record<string, string> = { left: 'l', right: 'r', lh: 'l', rh: 'r', lft: 'l', rgt: 'r' };

export function nameTokens(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => SYNONYMS[t] ?? t);
}

/** Similarity in [0, 1]: token-set overlap (Dice), side tokens must agree. */
export function nameSimilarity(a: string, b: string): number {
  const ta = new Set(nameTokens(a));
  const tb = new Set(nameTokens(b));
  if (!ta.size || !tb.size) return 0;
  const side = (s: Set<string>) => (s.has('l') ? 'l' : s.has('r') ? 'r' : '');
  if (side(ta) !== side(tb)) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  return (2 * common) / (ta.size + tb.size);
}

export function findAnchor(
  mergedName: string,
  baseNames: string[],
  mapping: Record<string, string> = {},
  threshold = 0.6,
): string | undefined {
  const lower = new Map(baseNames.map((n) => [n.toLowerCase(), n]));
  for (const [k, v] of Object.entries(mapping)) {
    if (k.toLowerCase() === mergedName.toLowerCase() && lower.has(v.toLowerCase())) return lower.get(v.toLowerCase());
  }
  const exact = lower.get(mergedName.toLowerCase());
  if (exact) return exact;
  let best: string | undefined;
  let bestScore = threshold;
  for (const n of baseNames) {
    const s = nameSimilarity(mergedName, n);
    if (s > bestScore) {
      bestScore = s;
      best = n;
    }
  }
  return best;
}
