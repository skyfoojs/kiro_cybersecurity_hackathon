import { STALE_AFTER_MS, FEED_SOURCES } from './sources';
import { feedMtime, readFeed } from './storage';
import { hostOf, normalizeUrl } from './normalize';
import type { FeedEntry } from './types';

const RELOAD_CHECK_MS = 30_000;
const LOCAL = 'local';

type Loaded = {
  id: string;
  mtimeMs: number;
  fetchedAt: number;
  byUrl: Map<string, FeedEntry>;
  byHost: Map<string, FeedEntry>;
  checkedAt: number;
};

const loaded = new Map<string, Loaded>();

function refresh(id: string, now: number): Loaded | null {
  const cur = loaded.get(id);
  if (cur && now - cur.checkedAt < RELOAD_CHECK_MS) return cur;
  const mtime = feedMtime(id);
  if (mtime === null) {
    loaded.delete(id);
    return null;
  }
  if (cur && cur.mtimeMs === mtime) {
    cur.checkedAt = now;
    return cur;
  }
  const read = readFeed(id);
  if (!read) {
    loaded.delete(id); // invalid file = missing
    return null;
  }
  const byUrl = new Map<string, FeedEntry>();
  const byHost = new Map<string, FeedEntry>();
  for (const e of read.file.entries) {
    byUrl.set(e.urlNorm, e);
    if (!byHost.has(e.host)) byHost.set(e.host, e);
  }
  const next: Loaded = { id, mtimeMs: read.mtimeMs, fetchedAt: Date.parse(read.file.fetchedAt), byUrl, byHost, checkedAt: now };
  loaded.set(id, next);
  return next;
}

export type FeedLookup = {
  exact: { source: string; entry: FeedEntry }[];
  host: { source: string; entry: FeedEntry }[];
  /** Downloaded feeds that were loaded and fresh. The local demo list does not count. */
  freshSources: string[];
  /** Downloaded feeds that were missing, invalid or stale. */
  unavailableSources: string[];
};

/** Synchronous, in-memory. No network. Reloads a source when its file changed (checked at most every 30 s). */
export function lookup(url: string, now = Date.now()): FeedLookup {
  const norm = normalizeUrl(url);
  const host = hostOf(url);
  const out: FeedLookup = { exact: [], host: [], freshSources: [], unavailableSources: [] };
  if (!norm || !host) return out;

  for (const id of [LOCAL, ...FEED_SOURCES.map((s) => s.id)]) {
    const feed = refresh(id, now);
    const isLocal = id === LOCAL;
    const fresh = feed !== null && (isLocal || now - feed.fetchedAt <= STALE_AFTER_MS);
    if (!isLocal) (fresh ? out.freshSources : out.unavailableSources).push(id);
    if (!feed || !fresh) continue;
    const exact = feed.byUrl.get(norm);
    if (exact) out.exact.push({ source: id, entry: exact });
    else {
      const byHost = feed.byHost.get(host);
      if (byHost) out.host.push({ source: id, entry: byHost });
    }
  }
  return out;
}

/** For `feeds:status`. */
export function status(now = Date.now()): { id: string; fetchedAt: string | null; count: number; stale: boolean }[] {
  return [LOCAL, ...FEED_SOURCES.map((s) => s.id)].map((id) => {
    const read = readFeed(id);
    if (!read) return { id, fetchedAt: null, count: 0, stale: true };
    return { id, fetchedAt: read.file.fetchedAt, count: read.file.count, stale: id !== LOCAL && now - Date.parse(read.file.fetchedAt) > STALE_AFTER_MS };
  });
}
