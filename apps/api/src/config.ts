import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { z } from 'zod';
import { Blocklist, BrandsConfig, RulesConfig, ScoringConfig } from '@safe-qr/shared';
import { ruleHandlers } from './rules/index';

const CONFIG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../config');

function load<T extends z.ZodType>(file: string, schema: T): z.infer<T> {
  const full = path.join(CONFIG_DIR, file);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(full, 'utf8'));
  } catch (err) {
    throw new Error(`[config] cannot read ${file}: ${(err as Error).message}`);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`[config] ${file} is invalid:\n${parsed.error.message}`);
  }
  return parsed.data;
}

function loadAll() {
  const rules = load('rules.json', RulesConfig);
  const brands = load('brands.json', BrandsConfig);
  const blocklist = load('blocklist.json', Blocklist);
  const scoring = load('scoring.json', ScoringConfig);

  for (const def of rules.rules) {
    const handler = ruleHandlers[def.id];
    if (!handler) throw new Error(`[config] rule ${def.id} has no handler in src/rules/index.ts`);
    const params = handler.params.safeParse(def.params);
    if (!params.success) throw new Error(`[config] rule ${def.id} has invalid params:\n${params.error.message}`);
  }

  return Object.freeze({
    rules: Object.freeze(rules.rules.filter((r) => r.enabled)),
    brands: Object.freeze(brands.brands),
    blocklist: Object.freeze(blocklist),
    scoring: Object.freeze(scoring),
  });
}

/** Loaded once at startup. Throws (and the server refuses to boot) on invalid config. */
export const config = loadAll();
export type AppConfig = typeof config;
