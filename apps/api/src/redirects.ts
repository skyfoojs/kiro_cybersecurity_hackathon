import http from 'node:http';
import https from 'node:https';
import type { Hop } from '@safe-qr/shared';
import { assertPublicUrl, guardedLookup, SsrfError } from './security/ssrf';

const MAX_REDIRECTS = 10;
const HOP_TIMEOUT_MS = 5_000;
const USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

export type RedirectStop =
  | { reason: 'private'; host: string }
  | { reason: 'scheme'; scheme: string; url: string }
  | { reason: 'max' }
  | { reason: 'error' };

export type RedirectResult = {
  hops: Hop[];
  finalUrl: string;
  /** Why we stopped before reaching a non-redirect response (null = reached it). */
  stop: RedirectStop | null;
};

type HopResponse = { status: number; location: string | null };

function requestOnce(url: URL, signal: AbortSignal): Promise<HopResponse> {
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method: 'GET',
        agent: false,
        lookup: guardedLookup(url),
        timeout: HOP_TIMEOUT_MS,
        signal,
        headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*;q=0.8' },
        // We only read status + Location here; cert problems are R-TLS's job.
        rejectUnauthorized: false,
      },
      (res) => {
        const loc = res.headers.location;
        resolve({ status: res.statusCode ?? 0, location: typeof loc === 'string' ? loc : null });
        res.destroy(); // never download the body
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

/** Manually follow HTTP redirects (max 10), SSRF-checking every hop. */
export async function followRedirects(
  start: string,
  onHop: (hop: Hop) => void,
  signal: AbortSignal,
): Promise<RedirectResult> {
  const hops: Hop[] = [];
  let current = new URL(start);

  const push = (hop: Hop) => {
    hops.push(hop);
    onHop(hop);
  };

  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let res: HopResponse;
    try {
      await assertPublicUrl(current);
      res = await requestOnce(current, signal);
    } catch (err) {
      push({ index: i, url: current.href, status: null, kind: 'final' });
      if (err instanceof SsrfError) return { hops, finalUrl: current.href, stop: { reason: 'private', host: err.host } };
      return { hops, finalUrl: current.href, stop: { reason: 'error' } };
    }

    const isRedirect = res.status >= 300 && res.status < 400 && res.location !== null;
    if (!isRedirect) {
      push({ index: i, url: current.href, status: res.status, kind: 'final' });
      return { hops, finalUrl: current.href, stop: null };
    }

    push({ index: i, url: current.href, status: res.status, kind: 'http' });

    let next: URL;
    try {
      next = new URL(res.location!, current);
    } catch {
      return { hops, finalUrl: current.href, stop: { reason: 'error' } };
    }
    if (next.protocol !== 'http:' && next.protocol !== 'https:') {
      return { hops, finalUrl: current.href, stop: { reason: 'scheme', scheme: next.protocol, url: next.href.slice(0, 200) } };
    }
    current = next;
  }
  return { hops, finalUrl: current.href, stop: { reason: 'max' } };
}
