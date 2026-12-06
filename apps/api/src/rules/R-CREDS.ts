import { z } from 'zod';
import { hostMatchesAny } from '../hosts';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({
  sensitiveAutocomplete: z.array(z.string().min(1)),
  sensitiveNamePatterns: z.array(z.string().min(1)),
});

/** Split "cardNumber", "user_pass-2" into lowercase word tokens so "pin" does not match "shipping". */
function tokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** A pattern matches a whole token; patterns of 4+ letters also match as a prefix ("pass" → "password"). */
export function nameLooksSensitive(name: string, patterns: readonly string[]): string | null {
  for (const t of tokens(name)) {
    const p = patterns.find((x) => t === x || (x.length >= 4 && t.startsWith(x)));
    if (p) return p;
  }
  return null;
}

const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'checkbox', 'radio', 'image', 'reset']);

/**
 * R2: a password / OTP / card field on a domain that is not an official domain of a known brand.
 * An official domain (brands.json) counts as verified, so a real bank's own login is not flagged.
 */
export const R_CREDS: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    if (!ctx.page) return ruleResult(def, false);
    if (ctx.brands.some((b) => hostMatchesAny(ctx.finalUrl, b.officialDomains))) return ruleResult(def, false);

    const found = new Set<string>();
    for (const input of ctx.page.inputs) {
      const type = input.type.toLowerCase();
      if (SKIP_TYPES.has(type)) continue;
      const ac = input.autocomplete.toLowerCase().trim();
      if (type === 'password') found.add('password');
      else if (p.sensitiveAutocomplete.includes(ac)) found.add(ac);
      else {
        const hit = nameLooksSensitive(input.name, p.sensitiveNamePatterns);
        if (hit) found.add(hit);
      }
    }
    return found.size > 0 ? ruleResult(def, true, { fields: [...found].slice(0, 5).join(', ') }) : ruleResult(def, false);
  },
};
