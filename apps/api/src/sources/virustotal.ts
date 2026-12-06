import { z } from 'zod';
import type { SourceResult } from '@safe-qr/shared';
import { config } from '../config';
import { env } from '../env';

export const name = 'virustotal';

const API = 'https://www.virustotal.com/api/v3/urls/';
const FETCH_TIMEOUT_MS = 4_500; // the source runner gives up at SOURCE_TIMEOUT_MS (5 s)
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX = 2_000;
/** Older than this, a clean report is "unknown", never "clean". */
const STALE_AFTER_S = 30 * 24 * 3600;
/** Free public API: 4 lookups/min. Stay under it per instance; over = "unknown", never "clean". */
const MAX_PER_MINUTE = 4;

/** Only the fields we use. VirusTotal's answer is third-party data: validate it, don't trust it. */
const VtUrlReport = z.object({
  data: z.object({
    attributes: z.object({
      last_analysis_stats: z.object({
        malicious: z.number().int().nonnegative(),
        suspicious: z.number().int().nonnegative(),
        harmless: z.number().int().nonnegative(),
        undetected: z.number().int().nonnegative(),
        timeout: z.number().int().nonnegative().optional(),
      }),
      last_analysis_date: z.number().int().optional(),
    }),
  }),
});

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

const cache = new Map<string, { result: SourceResult; expires: number }>();
let windowStart = 0;
let inWindow = 0;

function takeQuota(now: number): boolean {
  if (now - windowStart >= 60_000) {
    windowStart = now;
    inWindow = 0;
  }
  inWindow += 1;
  return inWindow <= MAX_PER_MINUTE;
}

/** VirusTotal's URL identifier: base64url of the URL, without padding. */
export function vtUrlId(url: string): string {
  return Buffer.from(url, 'utf8').toString('base64url');
}

/** Engine counts → our status. Thresholds come from scoring.json. */
export function classify(stats: z.infer<typeof VtUrlReport>['data']['attributes']['last_analysis_stats'], analysedAt: number | undefined, nowS: number): SourceResult {
  const total = stats.malicious + stats.suspicious + stats.harmless + stats.undetected + (stats.timeout ?? 0);
  const detail = `${stats.malicious}/${total} engines flag it as malicious${stats.suspicious ? `, ${stats.suspicious} as suspicious` : ''}`;
  if (stats.malicious >= config.scoring.overrides.virustotalMinEnginesMalicious) return { name, status: 'malicious', detail };
  if (stats.malicious > 0 || stats.suspicious > 0) return { name, status: 'suspicious', detail };
  if (total === 0 || analysedAt === undefined || nowS - analysedAt > STALE_AFTER_S) {
    return { name, status: 'unknown', detail: 'No recent VirusTotal analysis' };
  }
  return { name, status: 'clean', detail };
}

/**
 * VirusTotal URL reputation, LOOKUP ONLY. We never submit URLs for scanning: a submission is
 * shared with VirusTotal's users, and scanned links can carry personal tokens.
 * Not in VirusTotal / rate-limited / bad key / error = "unknown", never "clean". The key is never logged.
 */
export async function checkUrlWith(url: string, fetcher: Fetcher, key: string | undefined, now = Date.now()): Promise<SourceResult> {
  if (!key) return { name, status: 'unknown', detail: 'Not configured' };
  const hit = cache.get(url);
  if (hit && hit.expires > now) return hit.result;
  if (!takeQuota(now)) return { name, status: 'unknown', detail: 'Rate limited (free API: 4 lookups/min)' };

  let res: Response;
  try {
    res = await fetcher(API + vtUrlId(url), {
      headers: { 'x-apikey': key, accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return { name, status: 'unknown', detail: 'Lookup failed' };
  }

  let result: SourceResult;
  if (res.status === 404) result = { name, status: 'unknown', detail: 'Not in VirusTotal yet' };
  else if (res.status === 401 || res.status === 403) return { name, status: 'unknown', detail: 'API key rejected' };
  else if (res.status === 429) return { name, status: 'unknown', detail: 'Rate limited by VirusTotal' };
  else if (!res.ok) return { name, status: 'unknown', detail: `Lookup failed (HTTP ${res.status})` };
  else {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { name, status: 'unknown', detail: 'Invalid response' };
    }
    const parsed = VtUrlReport.safeParse(body);
    if (!parsed.success) return { name, status: 'unknown', detail: 'Invalid response' };
    const a = parsed.data.data.attributes;
    result = classify(a.last_analysis_stats, a.last_analysis_date, Math.floor(now / 1000));
  }

  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(url, { result, expires: now + CACHE_TTL_MS });
  return result;
}

export async function checkUrl(url: string): Promise<SourceResult> {
  return checkUrlWith(url, fetch, env.VIRUSTOTAL_API_KEY);
}

/** Tests only. */
export function _resetVirusTotalState(): void {
  cache.clear();
  windowStart = 0;
  inWindow = 0;
}
