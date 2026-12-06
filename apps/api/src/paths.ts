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
/**
 * Downloaded feeds (written at runtime). On Vercel only /tmp is writable (per instance, empty on cold start).
 * SAFEQR_FEEDS_DIR overrides it: the Vercel build uses that to write the baked snapshot below.
 */
export const FEEDS_DIR = process.env.SAFEQR_FEEDS_DIR
  ? path.resolve(API_ROOT, process.env.SAFEQR_FEEDS_DIR)
  : ON_VERCEL
    ? '/tmp/safeqr-feeds'
    : path.join(API_ROOT, 'data/feeds');
/** Read-only snapshot downloaded during `npm run build:vercel` and shipped with the function. */
export const BAKED_FEEDS_DIR = path.join(API_ROOT, 'data/feeds-baked');
