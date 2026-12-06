import { z } from 'zod';
import { snippet } from './text';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({});

/** R2: a meta-refresh or JavaScript redirect in the sandbox navigation log. */
export const R_JSREDIR: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const nav = ctx.page?.navigations.find((n) => n.kind === 'meta' || n.kind === 'js');
    return nav ? ruleResult(def, true, { kind: nav.kind === 'meta' ? 'meta-refresh' : 'JavaScript', url: snippet(nav.url, 100) }) : ruleResult(def, false);
  },
};
