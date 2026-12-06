import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FeedFile } from './types';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** Downloaded feeds (generated, git-ignored). */
export const FEEDS_DIR = path.resolve(HERE, '../../../data/feeds');
/** Hand-written demo entries (same shape, source "local"). Read-only config. */
export const LOCAL_FEED_FILE = path.resolve(HERE, '../../../config/local-feed.json');

export function feedPath(id: string): string {
  return id === 'local' ? LOCAL_FEED_FILE : path.join(FEEDS_DIR, `${id}.json`);
}

/** Read and validate. Any failure (missing, unreadable, invalid) = null: treated as missing. */
export function readFeed(id: string): { file: FeedFile; mtimeMs: number } | null {
  try {
    const p = feedPath(id);
    const file = FeedFile.parse(JSON.parse(readFileSync(p, 'utf8')));
    return { file, mtimeMs: statSync(p).mtimeMs };
  } catch {
    return null;
  }
}

export function feedMtime(id: string): number | null {
  try {
    return statSync(feedPath(id)).mtimeMs;
  } catch {
    return null;
  }
}

/** Validate, write to <name>.tmp, then rename. A crash can never leave a half-written feed. */
export function writeFeedAtomic(file: FeedFile): void {
  FeedFile.parse(file);
  mkdirSync(FEEDS_DIR, { recursive: true });
  const target = feedPath(file.source);
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify(file), 'utf8');
  renameSync(tmp, target);
}
