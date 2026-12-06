import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ exfilHosts: z.array(z.string()) });

/**
 * R2: form posts to another domain, or requests go to params.exfilHosts (Telegram/Discord webhooks).
 * TODO: compare ctx.page.forms[].action and ctx.page.requestUrls hosts against ctx.finalUrl; vars { host }.
 */
export const R_POST: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
