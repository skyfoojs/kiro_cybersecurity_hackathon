import type { SourceResult } from '@safe-qr/shared';
import { lookup } from './feeds/index';

export const name = 'feeds';
/** In-memory lookups: cheap enough to run on every hop of the redirect chain. */
export const local = true;

const names = (xs: { source: string }[]) => [...new Set(xs.map((x) => x.source))].join(', ');

/**
 * Threat-feed lookup against the local JSON files. No network at scan time.
 * exact URL match = malicious · host-only match = suspicious · no match on a fresh feed = clean (adds 0)
 * · no fresh feed = unknown. Fail closed: any error is "unknown".
 */
export async function checkUrl(url: string): Promise<SourceResult> {
  try {
    const r = lookup(url);
    if (r.exact.length > 0) {
      const e = r.exact[0]!.entry;
      const extra = [e.brand ? `brand: ${e.brand}` : null, e.score !== null ? `score ${e.score}` : null].filter(Boolean).join(', ');
      return { name, status: 'malicious', detail: `Exact match in ${names(r.exact)}${extra ? ` (${extra})` : ''}` };
    }
    if (r.host.length > 0) return { name, status: 'suspicious', detail: `Host listed in ${names(r.host)} (different path)` };
    if (r.freshSources.length > 0) return { name, status: 'clean', detail: `Not listed in ${r.freshSources.join(', ')}` };
    return { name, status: 'unknown', detail: 'Threat feeds unavailable' };
  } catch {
    return { name, status: 'unknown', detail: 'Feed lookup failed' };
  }
}
