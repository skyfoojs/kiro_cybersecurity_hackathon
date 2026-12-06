import net from 'node:net';
import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({});

/** Raw IP instead of a domain. URL parsing already normalises 0x7f.1 / decimal forms to dotted IPv4. */
export const R_IP: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const hit = ctx.chain.find((u) => net.isIP(u.hostname.replace(/^\[|\]$/g, '')) !== 0);
    return hit ? ruleResult(def, true, { host: hit.hostname }) : ruleResult(def, false);
  },
};
