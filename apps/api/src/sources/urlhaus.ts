import { z } from 'zod';
import type { SourceResult } from '@safe-qr/shared';
import { env } from '../env';

export const name = 'urlhaus';

/**
 * URLhaus (abuse.ch): URLs that distribute malware. POST /v1/url/ with an abuse.ch Auth-Key.
 * listed + online = malicious · listed + offline/unknown = suspicious (it served malware before)
 * · not listed = clean (adds 0; URLhaus only covers malware URLs) · anything else = unknown.
 */
const ENDPOINT = 'https://urlhaus-api.abuse.ch/v1/url/';
const REQUEST_TIMEOUT_MS = 4_500;
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX = 5_000;

// Only the fields we use. abuse.ch answers are third-party data: validate them.
const Answer = z.object({
  query_status: z.string().max(50),
  url_status: z.string().max(20).optional(),
  threat: z.string().max(60).nullable().optional(),
  tags: z.array(z.string().max(60)).max(50).nullable().optional(),
  date_added: z.string().max(40).optional(),
});

export type UrlhausDeps = { fetcher: (input: string, init: RequestInit) => Promise<Response>; key: string | undefined; now: () => number };

const cache = new Map<string, { result: SourceResult; expires: number }>();

export function toResult(a: z.infer<typeof Answer>): SourceResult {
  if (a.query_status === 'no_results') return { name, status: 'clean', detail: 'Not listed in URLhaus' };
  if (a.query_status !== 'ok') return { name, status: 'unknown', detail: `URLhaus: ${a.query_status}` };
  const what = [a.threat?.replace(/_/g, ' '), a.tags?.slice(0, 3).join(', ')].filter(Boolean).join(' · ');
  if (a.url_status === 'online') return { name, status: 'malicious', detail: `Listed in URLhaus, online${what ? ` (${what})` : ''}` };
  return { name, status: 'suspicious', detail: `Listed in URLhaus, ${a.url_status ?? 'status unknown'}${what ? ` (${what})` : ''}` };
}

export async function checkUrlWith(url: string, deps: UrlhausDeps): Promise<SourceResult> {
  if (!deps.key) return { name, status: 'unknown', detail: 'Not configured' };
  const hit = cache.get(url);
  if (hit && hit.expires > deps.now()) return hit.result;

  let res: Response;
  try {
    res = await deps.fetcher(ENDPOINT, {
      method: 'POST',
      headers: { 'Auth-Key': deps.key, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ url }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { name, status: 'unknown', detail: 'Lookup failed' }; // never log the request: the key is in it
  }
  if (res.status === 401 || res.status === 403) return { name, status: 'unknown', detail: 'API key rejected' };
  if (res.status === 429) return { name, status: 'unknown', detail: 'Rate limited by abuse.ch' };
  if (!res.ok) return { name, status: 'unknown', detail: `Lookup failed (HTTP ${res.status})` };

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { name, status: 'unknown', detail: 'Invalid response' };
  }
  const parsed = Answer.safeParse(body);
  if (!parsed.success) return { name, status: 'unknown', detail: 'Invalid response' };

  const result = toResult(parsed.data);
  if (result.status !== 'unknown') {
    if (cache.size >= CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(url, { result, expires: deps.now() + CACHE_TTL_MS });
  }
  return result;
}

export async function checkUrl(url: string): Promise<SourceResult> {
  return checkUrlWith(url, { fetcher: (i, init) => fetch(i, init), key: env.URLHAUS_API_KEY, now: () => Date.now() });
}

/** Tests only. */
export function _resetUrlhausCache(): void {
  cache.clear();
}
