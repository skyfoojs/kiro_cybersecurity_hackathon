import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ minCertAgeDays: z.number().int().nonnegative() });

/**
 * R1: no TLS, self-signed, or certificate issued less than params.minCertAgeDays ago.
 * TODO: tls.connect (servername = host, guarded lookup) -> getPeerCertificate(); http:// final URL = hit. vars { reason }.
 */
export const R_TLS: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
