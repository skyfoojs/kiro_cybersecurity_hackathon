import { z } from 'zod';
import { hostMatchesAny } from '../hosts';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({
  maxRedirects: z.number().int().nonnegative(),
  shorteners: z.array(z.string().min(1)),
  /** Weight when both too many redirects AND a shortener are present. One signal alone uses the rule's weight. */
  bothWeight: z.number().nonnegative(),
});

/** More than `maxRedirects` redirects, or a known shortener in the chain. */
export const R_HOPS: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const redirects = ctx.hops.filter((h) => h.kind !== 'final').length;
    const shortener = ctx.chain.find((u) => hostMatchesAny(u, p.shorteners));
    const tooMany = redirects > p.maxRedirects;
    if (tooMany || shortener) {
      const vars = { count: redirects, shortener: shortener ? ` (${shortener.hostname})` : '' };
      return ruleResult(def, true, vars, { weight: tooMany && shortener ? p.bothWeight : undefined });
    }
    return ruleResult(def, false);
  },
};
