import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ allowedSchemes: z.array(z.string()).min(1) });

/** Non-http(s), data: or javascript: anywhere in the chain (including Location targets). */
export const R_SCHEME: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const bad = [ctx.inputUrl, ...ctx.chain].find((u) => !p.allowedSchemes.includes(u.protocol));
    if (bad) return ruleResult(def, true, { scheme: bad.protocol });
    if (ctx.redirectStop?.reason === 'scheme') return ruleResult(def, true, { scheme: ctx.redirectStop.scheme });
    return ruleResult(def, false);
  },
};
