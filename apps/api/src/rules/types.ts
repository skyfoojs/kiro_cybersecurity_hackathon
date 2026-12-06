import type { z } from 'zod';
import type { Brand, Hop, PageFacts, RuleDef, RuleResult } from '@safe-qr/shared';
import type { RedirectStop } from '../redirects';
import { fillTemplate } from '../hosts';

export type RuleContext = {
  inputUrl: URL;
  /** Every http(s) URL in the redirect chain, in order (includes input and final). */
  chain: URL[];
  hops: Hop[];
  finalUrl: URL;
  redirectStop: RedirectStop | null;
  brands: readonly Brand[];
  /** Sandbox page facts. null in R1 and in quick mode. */
  page: PageFacts | null;
};

export type RuleHandler = {
  /** Validates `def.params` at startup and at run time. */
  params: z.ZodType;
  run: (ctx: RuleContext, def: RuleDef) => Promise<RuleResult>;
};

/** Build a RuleResult from the definition; all text comes from rules.json. */
export function ruleResult(def: RuleDef, hit: boolean, vars: Record<string, string | number> = {}): RuleResult {
  const isBlock = def.weight === 'block';
  return {
    id: def.id,
    hit,
    weight: isBlock ? 0 : (def.weight as number),
    block: isBlock && hit,
    label: def.label,
    detail:
      hit && def.detailTemplate
        ? { en: fillTemplate(def.detailTemplate.en, vars), bm: fillTemplate(def.detailTemplate.bm, vars) }
        : undefined,
  };
}
