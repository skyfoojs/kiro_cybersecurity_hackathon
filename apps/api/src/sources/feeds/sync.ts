import { buildFeedFile, parseFeed } from './parsers';
import { FEED_SOURCES, FETCH_MAX_BYTES, FETCH_TIMEOUT_MS, USER_AGENT, type FeedSourceConfig } from './sources';
import { readFeed, writeFeedAtomic } from './storage';

export type SyncOutcome =
  | { id: string; status: 'updated'; kept: number; dropped: number }
  | { id: string; status: 'skipped'; reason: string }
  | { id: string; status: 'failed'; reason: string };

const MAX_REDIRECTS = 3;

/** Download text with a timeout and a size cap. Redirects are only followed within the same host. */
export async function fetchText(url: string, signal?: AbortSignal): Promise<string> {
  let current = new URL(url);
  const origin = current.hostname;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const res = await fetch(current, {
      redirect: 'manual',
      headers: { 'user-agent': USER_AGENT, accept: 'application/json, text/plain, */*' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]) : AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`HTTP ${res.status} without Location`);
      const next = new URL(loc, current);
      if (next.hostname !== origin || next.protocol !== 'https:') throw new Error('Redirect to another host refused');
      current = next;
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > FETCH_MAX_BYTES) throw new Error('Response too large');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > FETCH_MAX_BYTES) throw new Error('Response too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw new Error('Too many redirects');
}

/**
 * Download one source, parse, validate and write atomically.
 * Any failure keeps the previous file. An empty or suspiciously small result never overwrites a good one.
 */
export async function syncSource(
  cfg: FeedSourceConfig,
  opts: { force?: boolean; fetcher?: (url: string) => Promise<string> } = {},
): Promise<SyncOutcome> {
  const previous = readFeed(cfg.id);
  if (!opts.force && previous && Date.now() - Date.parse(previous.file.fetchedAt) < cfg.minIntervalMs) {
    return { id: cfg.id, status: 'skipped', reason: 'downloaded recently' };
  }
  try {
    const body = await (opts.fetcher ?? fetchText)(cfg.url);
    const { entries, dropped } = parseFeed(cfg.format, body);
    const file = buildFeedFile({ source: cfg.id, category: cfg.category, upstreamUrl: cfg.url, license: cfg.license }, entries);
    if (file.count === 0) throw new Error('Feed parsed to zero entries');
    if (previous && previous.file.count >= 100 && file.count < previous.file.count * 0.1) {
      throw new Error(`Refusing to overwrite: ${file.count} entries vs ${previous.file.count} before`);
    }
    writeFeedAtomic(file);
    return { id: cfg.id, status: 'updated', kept: file.count, dropped };
  } catch (err) {
    return { id: cfg.id, status: 'failed', reason: (err as Error).message };
  }
}

/** All sources in parallel. One failure never stops the others. */
export async function syncAll(opts: { force?: boolean } = {}): Promise<SyncOutcome[]> {
  const settled = await Promise.allSettled(FEED_SOURCES.map((s) => syncSource(s, opts)));
  return settled.map((r, i) =>
    r.status === 'fulfilled' ? r.value : { id: FEED_SOURCES[i]!.id, status: 'failed' as const, reason: String(r.reason) },
  );
}
