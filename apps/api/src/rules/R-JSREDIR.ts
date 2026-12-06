import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({});

/**
 * R2: meta-refresh or JS redirect seen in the sandbox navigation log.
 * TODO: hit when ctx.page.navigations has kind 'meta' or 'js'; vars { kind, url }.
 */
export const R_JSREDIR: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
