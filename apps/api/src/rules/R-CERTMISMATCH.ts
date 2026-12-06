import { z } from 'zod';
import { certCoversHost, certNames, getPeerCert } from './cert';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({});

/**
 * R1: the TLS certificate does not cover the visited hostname.
 * Reuses the handshake R-TLS makes (cached per scan). No TLS or a failed handshake = no hit;
 * R-TLS already scores a missing certificate, so it is not double counted.
 */
export const R_CERTMISMATCH: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const info = await getPeerCert(ctx.finalUrl, ctx.certs);
    if (!info) return ruleResult(def, false);
    const host = ctx.finalUrl.hostname;
    if (certCoversHost(host, info.cert)) return ruleResult(def, false);
    return ruleResult(def, true, { names: certNames(info.cert), host: host.slice(0, 60) });
  },
};
