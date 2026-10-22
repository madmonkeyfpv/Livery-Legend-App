// Livery Legend AI proxy (Cloudflare Worker).
//   POST /design  {prompt, aircraft}  -> livery JSON (see src/ai/schema.ts)
//   GET  /image?url=...               -> the image, with CORS headers
// Holds the Anthropic API key so the static GitHub Pages app never sees it.
// Only the text prompt and aircraft name arrive here; aircraft files stay in the browser.

import Anthropic from '@anthropic-ai/sdk';
import { LIVERY_TOOL_SCHEMA } from '../../src/ai/schema';
import { MAX_IMAGE_BYTES, isAllowedOrigin, isImageContentType, parseDesignRequest, validateImageUrl } from './guards';
import { SYSTEM_PROMPT, userMessage } from './prompt';

export interface Env {
  ANTHROPIC_API_KEY: string;
  /** Comma-separated origins allowed to call the proxy, e.g. https://you.github.io */
  ALLOWED_ORIGINS: string;
  /** Optional Workers rate-limiting binding (see wrangler.toml). */
  RATE_LIMITER?: RateLimit;
}

const MODEL = 'claude-opus-5-5';
const MAX_ROUNDS = 8;

function cors(origin: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin ?? '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(origin) } });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('Origin');
    if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS ?? '')) return json({ error: 'Origin not allowed' }, 403, null);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });

    if (env.RATE_LIMITER) {
      const key = req.headers.get('CF-Connecting-IP') ?? 'unknown';
      const { success } = await env.RATE_LIMITER.limit({ key });
      if (!success) return json({ error: 'Too many requests; try again in a minute.' }, 429, origin);
    }

    const url = new URL(req.url);
    try {
      if (url.pathname === '/design' && req.method === 'POST') return await design(req, env, origin);
      if (url.pathname === '/image' && req.method === 'GET') return await image(url, origin);
      return json({ error: 'Not found' }, 404, origin);
    } catch (e) {
      console.error(e);
      if (e instanceof Anthropic.RateLimitError) return json({ error: 'The AI service is busy; try again shortly.' }, 429, origin);
      if (e instanceof Anthropic.APIError) return json({ error: `AI service error (${e.status ?? 'network'})` }, 502, origin);
      return json({ error: 'Unexpected error' }, 500, origin);
    }
  },
};

async function design(req: Request, env: Env, origin: string | null): Promise<Response> {
  const parsed = parseDesignRequest(await req.json().catch(() => null));
  if (typeof parsed === 'string') return json({ error: parsed }, 400, origin);

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const tools: Anthropic.Beta.BetaToolUnion[] = [
    { type: 'web_search_20260209', name: 'web_search', max_uses: 8 },
    { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 8 },
    {
      name: 'submit_livery',
      description: 'Submit the finished livery design. Call exactly once, when your research is done.',
      strict: true,
      input_schema: LIVERY_TOOL_SCHEMA as Anthropic.Beta.BetaTool.InputSchema,
    },
  ];
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: userMessage(parsed) }];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const msg = await client.beta.messages
      .stream({
        model: MODEL,
        max_tokens: 32000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        system: SYSTEM_PROMPT,
        tools,
        messages,
      })
      .finalMessage();

    const submit = msg.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use' && b.name === 'submit_livery');
    if (submit) return json(submit.input, 200, origin);

    if (msg.stop_reason === 'refusal') return json({ error: 'The AI declined this request.' }, 422, origin);
    if (msg.stop_reason === 'max_tokens') return json({ error: 'The AI ran out of room before finishing.' }, 502, origin);
    // Server tools paused (pause_turn) or the model answered in text: keep the
    // transcript append-only and continue.
    messages.push({ role: 'assistant', content: msg.content });
    if (msg.stop_reason !== 'pause_turn') {
      messages.push({ role: 'user', content: 'Please call submit_livery now with your design.' });
    }
  }
  return json({ error: 'The AI did not produce a design in time.' }, 504, origin);
}

async function image(url: URL, origin: string | null): Promise<Response> {
  const target = validateImageUrl(url.searchParams.get('url'));
  if (!target) return json({ error: 'Invalid image URL' }, 400, origin);
  const res = await fetch(target.toString(), {
    headers: { 'User-Agent': 'LiveryLegend/0.1 (+https://github.com/madmonkeyfpv/Livery-Legend-App)', Accept: 'image/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok || !res.body) return json({ error: `Image fetch failed (${res.status})` }, 502, origin);
  const ct = res.headers.get('Content-Type');
  if (!isImageContentType(ct)) return json({ error: 'That URL is not an image' }, 415, origin);
  if (Number(res.headers.get('Content-Length') ?? 0) > MAX_IMAGE_BYTES) return json({ error: 'Image too large' }, 413, origin);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_IMAGE_BYTES) return json({ error: 'Image too large' }, 413, origin);
  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': ct!,
      'Cache-Control': 'public, max-age=86400',
      // SVGs are rasterised by the app; never let one run as a document.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      ...cors(origin),
    },
  });
}
