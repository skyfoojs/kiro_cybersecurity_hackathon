import { z } from 'zod';
import { hostOf, normalizeUrl } from './normalize';
import { FeedFile, type FeedEntry } from './types';
import type { FeedSourceConfig } from './sources';

export type ParseResult = { entries: FeedEntry[]; dropped: number };

function toIso(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function makeEntry(rawUrl: string, extra: Partial<Pick<FeedEntry, 'brand' | 'score' | 'firstSeen'>> = {}): FeedEntry | null {
  const url = rawUrl.trim();
  const urlNorm = normalizeUrl(url);
  const host = hostOf(url);
  if (!urlNorm || !host) return null;
  return { url, urlNorm, host, brand: extra.brand ?? null, score: extra.score ?? null, firstSeen: extra.firstSeen ?? null };
}

const PhishuntRow = z.object({
  url: z.string(),
  company: z.string().nullish(),
  score: z.number().nullish(),
  first_seen: z.union([z.string(), z.number()]).nullish(),
});

/** phishunt: a JSON array of rows. Throws if the body is not an array; bad rows are dropped. */
export function parsePhishunt(body: string): ParseResult {
  const raw: unknown = JSON.parse(body);
  if (!Array.isArray(raw)) throw new Error('phishunt: expected a JSON array');
  const entries: FeedEntry[] = [];
  let dropped = 0;
  for (const item of raw) {
    const row = PhishuntRow.safeParse(item);
    const entry = row.success
      ? makeEntry(row.data.url, {
          brand: row.data.company?.trim() || null,
          score: typeof row.data.score === 'number' ? Math.max(0, Math.min(100, Math.round(row.data.score))) : null,
          firstSeen: toIso(row.data.first_seen),
        })
      : null;
    if (entry) entries.push(entry);
    else dropped++;
  }
  return { entries, dropped };
}

/** openphish: one URL per line. */
export function parseOpenphish(body: string): ParseResult {
  const entries: FeedEntry[] = [];
  let dropped = 0;
  for (const line of body.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const entry = makeEntry(line);
    if (entry) entries.push(entry);
    else dropped++;
  }
  return { entries, dropped };
}

export function parseFeed(format: FeedSourceConfig['format'], body: string): ParseResult {
  return format === 'phishunt-json' ? parsePhishunt(body) : parseOpenphish(body);
}

/** De-duplicate by urlNorm (keep the earliest firstSeen), sort by urlNorm, fill count, validate. */
export function buildFeedFile(
  meta: Pick<FeedFile, 'source' | 'category' | 'upstreamUrl' | 'license'>,
  entries: readonly FeedEntry[],
  fetchedAt = new Date().toISOString(),
): FeedFile {
  const byKey = new Map<string, FeedEntry>();
  for (const e of entries) {
    const prev = byKey.get(e.urlNorm);
    if (!prev || (e.firstSeen !== null && (prev.firstSeen === null || e.firstSeen < prev.firstSeen))) byKey.set(e.urlNorm, e);
  }
  const sorted = [...byKey.values()].sort((a, b) => (a.urlNorm < b.urlNorm ? -1 : a.urlNorm > b.urlNorm ? 1 : 0));
  return FeedFile.parse({ schemaVersion: 1, ...meta, fetchedAt, count: sorted.length, entries: sorted });
}
