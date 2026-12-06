import type { FeedFile } from './types';

/** Per-source download settings. Provider docs: see README ("Data: phishunt.io", OpenPhish is non-commercial). */
export type FeedSourceConfig = {
  id: string;
  url: string;
  format: 'phishunt-json' | 'openphish-text';
  category: FeedFile['category'];
  license: string;
  /** Do not download again before this much time has passed. */
  minIntervalMs: number;
};

export const FEED_SOURCES: readonly FeedSourceConfig[] = [
  { id: 'phishunt', url: 'https://phishunt.io/feed.json', format: 'phishunt-json', category: 'phishing', license: 'CC0-1.0', minIntervalMs: 3_600_000 },
  { id: 'openphish', url: 'https://raw.githubusercontent.com/openphish/public_feed/refs/heads/main/feed.txt', format: 'openphish-text', category: 'phishing', license: 'non-commercial', minIntervalMs: 43_200_000 },
];

/** A feed older than this is "unknown", never "clean". */
export const STALE_AFTER_MS = 7 * 24 * 3_600_000;
export const FETCH_TIMEOUT_MS = 15_000;
export const FETCH_MAX_BYTES = 50 * 1024 * 1024;
export const USER_AGENT = 'safe-qr-hackathon/0.1';
export const SYNC_EVERY_MS = 3_600_000;
