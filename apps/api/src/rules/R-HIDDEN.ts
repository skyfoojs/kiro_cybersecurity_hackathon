import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ minHiddenChars: z.number().int().nonnegative() });

/**
 * R2: hidden text (display:none, off-screen, tiny, same colour as background).
 * TODO: hit when ctx.page.hiddenText has >= params.minHiddenChars total; vars { count }.
 */
export const R_HIDDEN: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
