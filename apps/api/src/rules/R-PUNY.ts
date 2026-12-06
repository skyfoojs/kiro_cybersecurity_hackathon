import { domainToUnicode } from 'node:url';
import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({});

/** Punycode (xn--) labels, i.e. non-ASCII lookalike characters. URL() always converts IDNs to xn--. */
export const R_PUNY: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const hit = ctx.chain.find((u) => u.hostname.split('.').some((label) => label.startsWith('xn--')));
    if (!hit) return ruleResult(def, false);
    return ruleResult(def, true, { host: hit.hostname, unicode: domainToUnicode(hit.hostname) || hit.hostname });
  },
};
