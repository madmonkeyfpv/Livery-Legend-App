import type { AiRequest } from './schema';

/** Proxy base URL, set at build time (VITE_AI_ENDPOINT). Empty when AI is not configured. */
export const AI_ENDPOINT: string = (import.meta.env.VITE_AI_ENDPOINT ?? '').replace(/\/$/, '');

async function errorText(res: Response): Promise<string> {
  try {
    const j = await res.json();
    if (j && typeof j.error === 'string') return j.error;
  } catch {
    /* not JSON */
  }
  return `Request failed (${res.status})`;
}

/** Ask the proxy to research and design a livery. Only the prompt and aircraft name are sent. */
export async function requestLivery(req: AiRequest, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(`${AI_ENDPOINT}/design`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

/** Fetch a logo image through the proxy (the browser can't read most image hosts cross-origin). */
export async function fetchLogoImage(url: string): Promise<Blob> {
  const res = await fetch(`${AI_ENDPOINT}/image?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error(await errorText(res));
  return res.blob();
}
