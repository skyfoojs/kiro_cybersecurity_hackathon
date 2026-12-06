import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({});

/** A hop resolved to a private/internal IP. The check itself happens in security/ssrf.ts at every hop. */
export const R_PRIV: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    if (ctx.redirectStop?.reason === 'private') return ruleResult(def, true, { host: ctx.redirectStop.host });
    return ruleResult(def, false);
  },
};
