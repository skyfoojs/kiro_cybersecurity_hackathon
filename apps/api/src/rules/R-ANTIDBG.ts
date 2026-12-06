import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({
  patterns: z
    .array(
      z.object({
        what: z.string().min(1),
        pattern: z.string().min(1).refine((s) => {
          try {
            new RegExp(s, 'i');
            return true;
          } catch {
            return false;
          }
        }, 'invalid regular expression'),
      }),
    )
    .min(1),
});

/** R2: the page blocks right-click or DevTools, or hides its code (atob/eval/Function). Weak signal (+1): legitimate sites use eval too. */
export const R_ANTIDBG: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const scripts = ctx.page?.inlineScripts ?? [];
    const found = p.patterns.filter(({ pattern }) => {
      const re = new RegExp(pattern, 'i');
      return scripts.some((s) => re.test(s));
    });
    return found.length > 0 ? ruleResult(def, true, { what: found.map((f) => f.what).slice(0, 4).join(', ') }) : ruleResult(def, false);
  },
};
