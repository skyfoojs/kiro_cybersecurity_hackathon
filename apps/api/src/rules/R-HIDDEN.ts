import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ minHiddenChars: z.number().int().nonnegative() });

/** R2: hidden text (display:none, off-screen, tiny, same colour as the background) over a minimum size. Hidden text never goes to the LLM. */
export const R_HIDDEN: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const blocks = ctx.page?.hiddenText.filter((t) => t.trim().length > 0) ?? [];
    const chars = blocks.reduce((n, t) => n + t.trim().length, 0);
    return blocks.length > 0 && chars >= p.minHiddenChars ? ruleResult(def, true, { count: blocks.length }) : ruleResult(def, false);
  },
};
