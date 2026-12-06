import type { Verdict } from '@safe-qr/shared';

const TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 1000;
const cache = new Map<string, { verdict: Verdict; expires: number }>();

export function cacheKey(url: URL, deepScan: boolean): string {
  return `${deepScan ? 'deep' : 'quick'}|${url.href}`;
}

export function getCached(key: string): Verdict | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expires < Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.verdict;
}

export function setCached(key: string, verdict: Verdict): void {
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { verdict, expires: Date.now() + TTL_MS });
}
