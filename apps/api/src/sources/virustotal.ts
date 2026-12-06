import { z } from 'zod';
import type { SourceResult } from '@safe-qr/shared';
import { config } from '../config';
import { env } from '../env';

export const name = 'virustotal';

const BASE = 'https://www.virustotal.com/api/v3';
const REQUEST_TIMEOUT_MS = 6_000;
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX = 2_000;
/** Older than this, a clean report is "unknown", never "clean". */
const STALE_AFTER_S = 30 * 24 * 3600;
/** Free public API: 4 requests/min. Stay under it per instance; over = "unknown", never "clean". */
const MAX_PER_MINUTE = 4;
/** First poll after this long (an analysis usually takes ~15 s), then every POLL_EVERY_MS. */
const FIRST_POLL_MS = 15_000;
const POLL_EVERY_MS = 8_000;

/** The source runner's own timeout for this source: the whole lookup + submit + wait. */
export const timeoutMs = env.VIRUSTOTAL_WAIT_MS + 2 * REQUEST_TIMEOUT_MS;

// Only the fields we use. VirusTotal's answers are third-party data: validate them, don't trust them.
const Stats = z.object({
  malicious: z.number().int().nonnegative(),
  suspicious: z.number().int().nonnegative(),
  harmless: z.number().int().nonnegative(),
  undetected: z.number().int().nonnegative(),
  timeout: z.number().int().nonnegative().optional(),
});
type Stats = z.infer<typeof Stats>;
const UrlReport = z.object({ data: z.object({ attributes: z.object({ last_analysis_stats: Stats, last_analysis_date: z.number().int().optional() }) }) });
const Submitted = z.object({ data: z.object({ type: z.literal('analysis'), id: z.string().min(1).max(300) }) });
const Analysis = z.object({
  data: z.object({ attributes: z.object({ status: z.enum(['queued', 'in-progress', 'completed']), stats: Stats.partial().optional() }) }),
});

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;
export type VtDeps = {
  fetcher: Fetcher;
  key: string | undefined;
  submitMode: 'off' | 'no-query' | 'full';
  waitMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};
export type CheckOptions = {
  /** Allowed to submit this URL if VirusTotal doesn't know it (the pipeline sets it for the final URL only). */
  submit?: boolean;
};

const cache = new Map<string, { result: SourceResult; expires: number }>();
let calls: number[] = [];

/** Reserve `n` requests in the last-60-s window, or refuse. */
function reserve(n: number, now: number): boolean {
  calls = calls.filter((t) => now - t < 60_000);
  if (calls.length + n > MAX_PER_MINUTE) return false;
  for (let i = 0; i < n; i++) calls.push(now);
  return true;
}

/** VirusTotal's URL identifier: base64url of the URL, without padding. */
export function vtUrlId(url: string): string {
  return Buffer.from(url, 'utf8').toString('base64url');
}

/** What we submit. Credentials are always dropped; `no-query` also drops ?query and #fragment. */
export function submissionUrl(url: string, mode: 'no-query' | 'full'): string {
  const u = new URL(url);
  u.username = '';
  u.password = '';
  if (mode === 'no-query') {
    u.search = '';
    u.hash = '';
  }
  return u.href;
}

/** Engine counts → our status. Thresholds come from scoring.json. `fresh` = the analysis is recent. */
export function classify(stats: Stats, fresh: boolean, note = ''): SourceResult {
  const total = stats.malicious + stats.suspicious + stats.harmless + stats.undetected + (stats.timeout ?? 0);
  const detail = `${stats.malicious}/${total} engines flag it as malicious${stats.suspicious ? `, ${stats.suspicious} as suspicious` : ''}${note}`;
  if (stats.malicious >= config.scoring.overrides.virustotalMinEnginesMalicious) return { name, status: 'malicious', detail };
  if (stats.malicious > 0 || stats.suspicious > 0) return { name, status: 'suspicious', detail };
  if (total === 0 || !fresh) return { name, status: 'unknown', detail: 'No recent VirusTotal analysis' };
  return { name, status: 'clean', detail };
}

async function getJson(deps: VtDeps, path: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  const res = await deps.fetcher(BASE + path, {
    ...init,
    headers: { 'x-apikey': deps.key!, accept: 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // handled by the caller's schema check
  }
  return { status: res.status, body };
}

function httpFailure(status: number): SourceResult {
  if (status === 401 || status === 403) return { name, status: 'unknown', detail: 'API key rejected' };
  if (status === 429) return { name, status: 'unknown', detail: 'Rate limited by VirusTotal' };
  return { name, status: 'unknown', detail: `Lookup failed (HTTP ${status})` };
}

/** Submit a URL VirusTotal doesn't know, then poll its analysis until it completes or we run out of time. */
async function submitAndWait(url: string, deps: VtDeps): Promise<SourceResult> {
  const mode = deps.submitMode as 'no-query' | 'full';
  const target = submissionUrl(url, mode);
  const note = mode === 'no-query' && target !== url ? ' (scanned without the query string)' : '';
  // POST + up to two polls must fit the per-minute quota, otherwise don't start.
  if (!reserve(3, deps.now())) return { name, status: 'unknown', detail: 'Not in VirusTotal yet (rate limited, not submitted)' };

  const sub = await getJson(deps, '/urls', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ url: target }).toString(),
  });
  if (sub.status !== 200) return httpFailure(sub.status);
  const submitted = Submitted.safeParse(sub.body);
  if (!submitted.success) return { name, status: 'unknown', detail: 'Invalid response' };

  const deadline = deps.now() + deps.waitMs;
  let wait = FIRST_POLL_MS;
  for (let polls = 0; polls < 2 || reserve(1, deps.now()); polls++) {
    if (deps.now() + wait > deadline) break;
    await deps.sleep(wait);
    wait = POLL_EVERY_MS;
    const a = await getJson(deps, `/analyses/${encodeURIComponent(submitted.data.data.id)}`);
    if (a.status !== 200) return httpFailure(a.status);
    const parsed = Analysis.safeParse(a.body);
    if (!parsed.success) return { name, status: 'unknown', detail: 'Invalid response' };
    const { status, stats } = parsed.data.data.attributes;
    if (status === 'completed') {
      const full = Stats.safeParse({ malicious: 0, suspicious: 0, harmless: 0, undetected: 0, ...stats });
      return full.success ? classify(full.data, true, `${note}, fresh scan`) : { name, status: 'unknown', detail: 'Invalid response' };
    }
  }
  return { name, status: 'unknown', detail: 'Submitted to VirusTotal, analysis not finished in time' };
}

/**
 * VirusTotal URL reputation. Looks up the existing report first. If VirusTotal has none and
 * `submit` is allowed, submits the URL (Scan URL API, see VIRUSTOTAL_SUBMIT) and waits for the analysis.
 * Not known / not finished / rate-limited / bad key / error = "unknown", never "clean". The key is never logged.
 */
export async function checkUrlWith(url: string, deps: VtDeps, opts: CheckOptions = {}): Promise<SourceResult> {
  if (!deps.key) return { name, status: 'unknown', detail: 'Not configured' };
  const hit = cache.get(url);
  if (hit && hit.expires > deps.now()) return hit.result;
  if (!reserve(1, deps.now())) return { name, status: 'unknown', detail: 'Rate limited (free API: 4 requests/min)' };

  let result: SourceResult;
  try {
    const look = await getJson(deps, `/urls/${vtUrlId(url)}`);
    if (look.status === 404) {
      result =
        opts.submit && deps.submitMode !== 'off'
          ? await submitAndWait(url, deps)
          : { name, status: 'unknown', detail: 'Not in VirusTotal yet' };
    } else if (look.status !== 200) {
      result = httpFailure(look.status);
    } else {
      const parsed = UrlReport.safeParse(look.body);
      if (!parsed.success) result = { name, status: 'unknown', detail: 'Invalid response' };
      else {
        const a = parsed.data.data.attributes;
        const fresh = a.last_analysis_date !== undefined && Math.floor(deps.now() / 1000) - a.last_analysis_date <= STALE_AFTER_S;
        result = classify(a.last_analysis_stats, fresh);
      }
    }
  } catch {
    result = { name, status: 'unknown', detail: 'Lookup failed' };
  }

  // Cache real answers only: an "unknown" (not finished yet, rate limited, …) should be retried next time.
  if (result.status !== 'unknown') {
    if (cache.size >= CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(url, { result, expires: deps.now() + CACHE_TTL_MS });
  }
  return result;
}

const liveDeps: VtDeps = {
  fetcher: (input, init) => fetch(input, init),
  get key() {
    return env.VIRUSTOTAL_API_KEY;
  },
  submitMode: env.VIRUSTOTAL_SUBMIT,
  waitMs: env.VIRUSTOTAL_WAIT_MS,
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export async function checkUrl(url: string, opts: CheckOptions = {}): Promise<SourceResult> {
  return checkUrlWith(url, liveDeps, opts);
}

/** Tests only. */
export function _resetVirusTotalState(): void {
  cache.clear();
  calls = [];
}
