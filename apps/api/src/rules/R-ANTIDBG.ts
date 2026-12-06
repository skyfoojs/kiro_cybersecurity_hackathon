import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ patterns: z.array(z.string()) });

/**
 * R2: blocks right-click / DevTools, or obfuscated atob/eval.
 * TODO: run params.patterns over ctx.page.inlineScripts; vars { what }.
 */
export const R_ANTIDBG: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
