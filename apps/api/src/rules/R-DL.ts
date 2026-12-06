import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ extensions: z.array(z.string()) });

/**
 * R2: page triggered a file download (blocked by the sandbox) with a risky extension.
 * TODO: hit when ctx.page.downloads has a name ending in params.extensions; vars { file }.
 */
export const R_DL: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
