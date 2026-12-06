import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ patterns: z.array(z.string()).refine((ps) => ps.every((p) => { try { new RegExp(p, 'i'); return true; } catch { return false; } }), 'invalid regex') });

/**
 * R2: text aimed at AI scanners or "this site is safe" claims.
 * TODO: run params.patterns (case-insensitive) over visibleText, hiddenText, title, metaTexts, comments; vars { snippet } (truncate to 80 chars).
 */
export const R_INJECT: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
