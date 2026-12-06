import { z } from 'zod';
import type { LocalizedText } from '@safe-qr/shared';
import { certAgeDays, getPeerCert, isSelfSigned } from './cert';
import { ruleResult, type RuleHandler } from './types';

const Text = z.object({ en: z.string(), bm: z.string() });
const Params = z.object({
  minCertAgeDays: z.number().int().nonnegative(),
  /** Weight for "no TLS" and "self-signed". A fresh certificate uses the rule's own weight. */
  severeWeight: z.number().nonnegative(),
  reasons: z.object({ noTls: Text, selfSigned: Text, freshCert: Text }),
});

/** R1: no TLS, self-signed, or certificate issued less than params.minCertAgeDays ago. */
export const R_TLS: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const hit = (reason: LocalizedText, severe: boolean) =>
      ruleResult(def, true, { reason: reason.en }, { weight: severe ? p.severeWeight : undefined, bmVars: { reason: reason.bm } });

    if (ctx.finalUrl.protocol === 'http:') return hit(p.reasons.noTls, true);
    // Handshake failed or timed out: unknown, so no hit and no reassurance.
    const info = await getPeerCert(ctx.finalUrl, ctx.certs);
    if (!info) return ruleResult(def, false);
    if (isSelfSigned(info)) return hit(p.reasons.selfSigned, true);
    const age = certAgeDays(info);
    if (age !== null && age < p.minCertAgeDays) return hit(p.reasons.freshCert, false);
    return ruleResult(def, false);
  },
};
