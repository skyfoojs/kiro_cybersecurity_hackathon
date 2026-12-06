import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BAKED_FEEDS_DIR, CONFIG_DIR, FEEDS_DIR } from '../../paths';
import { FeedFile } from './types';

/** Downloaded feeds (generated, git-ignored; /tmp on Vercel). */
export { FEEDS_DIR };
/** Hand-written demo entries (same shape, source "local"). Read-only config. */
export const LOCAL_FEED_FILE = path.join(CONFIG_DIR, 'local-feed.json');

/** Where downloads are written. */
export function feedPath(id: string): string {
  return id === 'local' ? LOCAL_FEED_FILE : path.join(FEEDS_DIR, `${id}.json`);
}

function mtimeOf(p: string): number | null {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * The file to READ: the runtime download if there is one, else the snapshot baked in at build
 * time (so a cold Vercel instance has feeds before its first background download finishes).
 */
function readablePath(id: string): string | null {
  const runtime = feedPath(id);
  if (id === 'local' || mtimeOf(runtime) !== null) return runtime;
  const baked = path.join(BAKED_FEEDS_DIR, `${id}.json`);
  return path.resolve(baked) !== path.resolve(runtime) && mtimeOf(baked) !== null ? baked : null;
}

/** Read and validate. Any failure (missing, unreadable, invalid) = null: treated as missing. */
export function readFeed(id: string): { file: FeedFile; mtimeMs: number } | null {
  try {
    const p = readablePath(id);
    if (!p) return null;
    const file = FeedFile.parse(JSON.parse(readFileSync(p, 'utf8')));
    return { file, mtimeMs: statSync(p).mtimeMs };
  } catch {
    return null;
  }
}

/** Changes when the file we'd read changes (baked → runtime download included). */
export function feedMtime(id: string): number | null {
  const p = readablePath(id);
  return p ? mtimeOf(p) : null;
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
