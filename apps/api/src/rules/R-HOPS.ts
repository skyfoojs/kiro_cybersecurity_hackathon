import { z } from 'zod';
import { hostMatchesAny } from '../hosts';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({
  maxRedirects: z.number().int().nonnegative(),
  shorteners: z.array(z.string().min(1)),
});

/** More than `maxRedirects` redirects, or a known shortener in the chain. */
export const R_HOPS: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const redirects = ctx.hops.filter((h) => h.kind !== 'final').length;
    const shortener = ctx.chain.find((u) => hostMatchesAny(u, p.shorteners));
    if (redirects > p.maxRedirects || shortener) {
      return ruleResult(def, true, { count: redirects, shortener: shortener ? ` (${shortener.hostname})` : '' });
    }
    return ruleResult(def, false);
  },
};
