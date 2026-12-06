import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({});
const FreeHosts = z.object({ schemaVersion: z.literal(1), updatedAt: z.string(), suffixes: z.array(z.string().min(1)) });

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'data/freeHosts.json');

let cached: readonly string[] | null = null;

/** Loaded once. A missing or invalid file logs a warning and gives an empty list; it never crashes a scan. */
function loadSuffixes(file = FILE): readonly string[] {
  if (cached) return cached;
  try {
    cached = FreeHosts.parse(JSON.parse(readFileSync(file, 'utf8'))).suffixes.map((s) => s.toLowerCase());
  } catch (err) {
    console.warn(`[R-FREEHOST] free-host list unavailable: ${(err as Error).message}`);
    cached = [];
  }
  return cached;
}

/** The matching suffix if `host` is a subdomain of it. The bare platform domain does not match. */
export function matchFreeHost(host: string, suffixes: readonly string[]): string | null {
  const h = host.toLowerCase();
  return suffixes.find((s) => h !== s && h.endsWith(`.${s}`)) ?? null;
}

/**
 * R1: the host is a subdomain of a free-hosting or tunnel platform. Context, not proof (+1).
 * Note: on such a host R-AGE measures the platform's domain age, not the attacker's,
 * so a "not new" result there is not reassurance.
 */
export const R_FREEHOST: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const suffix = matchFreeHost(ctx.finalUrl.hostname, loadSuffixes());
    return suffix ? ruleResult(def, true, { suffix }) : ruleResult(def, false);
  },
};
