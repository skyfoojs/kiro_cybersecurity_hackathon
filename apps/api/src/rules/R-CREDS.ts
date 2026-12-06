import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ sensitiveAutocomplete: z.array(z.string()), sensitiveNamePatterns: z.array(z.string()) });

/**
 * R2: password / OTP / card inputs on a domain that is not an official brand domain.
 * TODO: match ctx.page.inputs against params.sensitiveAutocomplete / sensitiveNamePatterns and type=password; vars { fields }.
 */
export const R_CREDS: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
