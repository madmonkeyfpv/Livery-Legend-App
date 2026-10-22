// Request guards for the AI proxy. Pure functions (no Workers or SDK imports)
// so the app's Vitest suite can test them.

export const MAX_PROMPT_CHARS = 1000;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** `allowed` is a comma-separated list of origins, or "*". */
export function isAllowedOrigin(origin: string | null, allowed: string): boolean {
  if (allowed.trim() === '*') return true;
  if (!origin) return false;
  return allowed
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean)
    .includes(origin.replace(/\/$/, ''));
}

/**
 * Only plain http(s) URLs to public host names: no credentials, no IP
 * literals, no localhost or internal-looking names.
 */
export function validateImageUrl(raw: string | null): URL | null {
  if (!raw || raw.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host === 'localhost') return null;
  if (/^[\d.]+$/.test(host) || host.startsWith('[') || host.includes(':')) return null;
  if (u.port && u.port !== '80' && u.port !== '443') return null;
  return u;
}

export function isImageContentType(ct: string | null): boolean {
  return !!ct && /^image\/(png|jpeg|gif|webp|svg\+xml|bmp|avif)\b/i.test(ct.trim());
}

export interface DesignRequestBody {
  prompt: string;
  aircraft: { title: string; manufacturer: string; type: string };
}

/** Validate and normalise the /design request body. Returns an error message on failure. */
export function parseDesignRequest(body: unknown): DesignRequestBody | string {
  if (!body || typeof body !== 'object') return 'Body must be a JSON object';
  const b = body as Record<string, unknown>;
  if (typeof b.prompt !== 'string' || !b.prompt.trim()) return 'Missing prompt';
  if (b.prompt.length > MAX_PROMPT_CHARS) return `Prompt is longer than ${MAX_PROMPT_CHARS} characters`;
  const a = (b.aircraft && typeof b.aircraft === 'object' ? b.aircraft : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v.slice(0, 120) : '');
  return { prompt: b.prompt.trim(), aircraft: { title: s(a.title), manufacturer: s(a.manufacturer), type: s(a.type) } };
}
