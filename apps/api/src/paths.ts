import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * apps/api, whether this runs from src/ (tsx) or from the bundled dist/app.mjs on Vercel:
 * both files sit exactly one level below it. Every runtime file path starts here.
 */
export const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** True inside a Vercel Function. */
export const ON_VERCEL = process.env.VERCEL === '1';

export const CONFIG_DIR = path.join(API_ROOT, 'config');
export const FREE_HOSTS_FILE = path.join(API_ROOT, 'src/rules/data/freeHosts.json');
/** Downloaded feeds. On Vercel only /tmp is writable (per instance, lost on cold start). */
export const FEEDS_DIR = ON_VERCEL ? '/tmp/safeqr-feeds' : path.join(API_ROOT, 'data/feeds');
