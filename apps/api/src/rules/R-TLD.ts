import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ tlds: z.array(z.string().min(1)) });

/** High-abuse TLD anywhere in the chain. */
export const R_TLD: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const tlds = new Set(Params.parse(def.params).tlds.map((t) => t.toLowerCase().replace(/^\./, '')));
    for (const url of ctx.chain) {
      const tld = url.hostname.toLowerCase().split('.').pop() ?? '';
      if (tlds.has(tld)) return ruleResult(def, true, { tld });
    }
    return ruleResult(def, false);
  },
};
