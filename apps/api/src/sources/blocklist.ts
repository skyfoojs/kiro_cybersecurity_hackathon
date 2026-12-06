import type { SourceResult } from '@safe-qr/shared';
import { config } from '../config';
import { hostMatchesAny, tryParseUrl } from '../hosts';

export const name = 'blocklist';
/** In-memory, offline: cheap enough to run on every hop. */
export const local = true;

/** Our own list (config/blocklist.json). Instant and works offline. */
export async function checkUrl(url: string): Promise<SourceResult> {
  const u = tryParseUrl(url);
  if (!u) return { name, status: 'unknown', detail: 'Invalid URL' };
  if (hostMatchesAny(u, config.blocklist.block)) return { name, status: 'malicious', detail: `${u.hostname} is on the local blocklist` };
  if (hostMatchesAny(u, config.blocklist.allow)) return { name, status: 'clean', detail: `${u.hostname} is on the local allowlist` };
  return { name, status: 'clean', detail: `${u.hostname} is not on the local blocklist` };
}
