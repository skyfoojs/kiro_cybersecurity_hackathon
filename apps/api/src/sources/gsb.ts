import type { SourceResult } from '@safe-qr/shared';
import { env } from '../env';

export const name = 'google-safe-browsing';

/**
 * Google Safe Browsing v5 `urls:search` (v4 is deprecated). Non-commercial use only (Google's terms).
 * The endpoint answers in protobuf only (`alt=json` is rejected), so this file decodes the tiny
 * SearchUrlsResponse by hand instead of adding a protobuf dependency:
 *   SearchUrlsResponse { repeated ThreatUrl threats = 1; Duration cache_duration = 2; }
 *   ThreatUrl          { string url = 1; repeated ThreatType threat_types = 2 (packed); }
 *   Duration           { int64 seconds = 1; int32 nanos = 2; }
 */
const ENDPOINT = 'https://safebrowsing.googleapis.com/v5/urls:search';
const REQUEST_TIMEOUT_MS = 4_500;
const MAX_RESPONSE_BYTES = 256 * 1024;
/** Google: a "no match" answer may be cached longer than cacheDuration, but never beyond 24 h. */
const MAX_CACHE_S = 24 * 3600;
const CACHE_MAX = 5_000;

const THREAT_TYPES: Record<number, string> = {
  1: 'malware',
  2: 'phishing / social engineering',
  3: 'unwanted software',
  4: 'potentially harmful app',
};

export type GsbAnswer = { threats: { url: string; types: number[] }[]; cacheSeconds: number };

// ---------------------------------------------------------------------------
// Minimal protobuf reader (varint + length-delimited only, which is all this message uses)
// ---------------------------------------------------------------------------

function readVarint(b: Uint8Array, pos: number): [value: number, next: number] {
  let value = 0;
  let shift = 0;
  for (let i = pos; i < b.length && i < pos + 10; i++) {
    const byte = b[i]!;
    value += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if ((byte & 0x80) === 0) return [value, i + 1];
  }
  throw new Error('bad varint');
}

type Field = { field: number; wire: number; varint?: number; bytes?: Uint8Array };

function readFields(b: Uint8Array): Field[] {
  const out: Field[] = [];
  let pos = 0;
  while (pos < b.length) {
    const [tag, afterTag] = readVarint(b, pos);
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) {
      const [v, next] = readVarint(b, afterTag);
      out.push({ field, wire, varint: v });
      pos = next;
    } else if (wire === 2) {
      const [len, start] = readVarint(b, afterTag);
      if (start + len > b.length) throw new Error('truncated');
      out.push({ field, wire, bytes: b.subarray(start, start + len) });
      pos = start + len;
    } else if (wire === 5) pos = afterTag + 4; // fixed32: skip
    else if (wire === 1) pos = afterTag + 8; // fixed64: skip
    else throw new Error(`unsupported wire type ${wire}`);
  }
  return out;
}

/** Decode SearchUrlsResponse. Throws on malformed input (the caller turns that into "unknown"). */
export function decodeSearchUrlsResponse(b: Uint8Array): GsbAnswer {
  const answer: GsbAnswer = { threats: [], cacheSeconds: 0 };
  for (const f of readFields(b)) {
    if (f.field === 1 && f.bytes) {
      const t = { url: '', types: [] as number[] };
      for (const g of readFields(f.bytes)) {
        if (g.field === 1 && g.bytes) t.url = new TextDecoder().decode(g.bytes).slice(0, 2_000);
        else if (g.field === 2 && g.bytes) {
          // packed repeated enum
          let p = 0;
          while (p < g.bytes.length) {
            const [v, next] = readVarint(g.bytes, p);
            t.types.push(v);
            p = next;
          }
        } else if (g.field === 2 && g.varint !== undefined) t.types.push(g.varint); // unpacked form
      }
      if (answer.threats.length < 50) answer.threats.push(t);
    } else if (f.field === 2 && f.bytes) {
      for (const g of readFields(f.bytes)) if (g.field === 1 && g.varint !== undefined) answer.cacheSeconds = g.varint;
    }
  }
  return answer;
}

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------

export type GsbDeps = { fetcher: (input: string, init: RequestInit) => Promise<Response>; key: string | undefined; now: () => number };

const cache = new Map<string, { result: SourceResult; expires: number }>();

/** Any match = malicious. No match = clean (Google's lists are authoritative for what they cover). Errors = unknown. */
export function toResult(answer: GsbAnswer): SourceResult {
  if (answer.threats.length === 0) return { name, status: 'clean', detail: "Not on Google's Safe Browsing lists" };
  const types = [...new Set(answer.threats.flatMap((t) => t.types))].map((t) => THREAT_TYPES[t] ?? `type ${t}`);
  return { name, status: 'malicious', detail: `Google lists it as ${types.join(', ') || 'unsafe'}` };
}

export async function checkUrlWith(url: string, deps: GsbDeps): Promise<SourceResult> {
  if (!deps.key) return { name, status: 'unknown', detail: 'Not configured' };
  const hit = cache.get(url);
  if (hit && hit.expires > deps.now()) return hit.result;

  let res: Response;
  try {
    res = await deps.fetcher(`${ENDPOINT}?${new URLSearchParams([['urls', url], ['key', deps.key]])}`, {
      headers: { accept: 'application/x-protobuf' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { name, status: 'unknown', detail: 'Lookup failed' }; // never log the request: the key is in it
  }
  if (res.status === 400 || res.status === 403) return { name, status: 'unknown', detail: 'API key rejected or API not enabled' };
  if (res.status === 429) return { name, status: 'unknown', detail: 'Rate limited by Google' };
  if (!res.ok) return { name, status: 'unknown', detail: `Lookup failed (HTTP ${res.status})` };

  let answer: GsbAnswer;
  try {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > MAX_RESPONSE_BYTES) return { name, status: 'unknown', detail: 'Invalid response' };
    answer = decodeSearchUrlsResponse(buf);
  } catch {
    return { name, status: 'unknown', detail: 'Invalid response' };
  }

  const result = toResult(answer);
  const ttlS = Math.min(answer.threats.length === 0 ? Math.max(answer.cacheSeconds, 300) : answer.cacheSeconds, MAX_CACHE_S);
  if (ttlS > 0) {
    if (cache.size >= CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(url, { result, expires: deps.now() + ttlS * 1000 });
  }
  return result;
}

export async function checkUrl(url: string): Promise<SourceResult> {
  return checkUrlWith(url, { fetcher: (i, init) => fetch(i, init), key: env.GSB_API_KEY, now: () => Date.now() });
}

/** Tests only. */
export function _resetGsbCache(): void {
  cache.clear();
}
