import { domainToUnicode } from 'node:url';
import { z } from 'zod';
import { hostMatchesAny } from '../hosts';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({
  maxDistance: z.number().int().nonnegative(),
  minLabelLength: z.number().int().positive(),
  confusables: z.record(z.string(), z.string()),
});
type Params = z.infer<typeof Params>;

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = cur;
  }
  return prev[b.length]!;
}

function normalise(s: string, confusables: Params['confusables']): string {
  let out = s.toLowerCase();
  // Longest keys first so "rn" wins over "r".
  for (const key of Object.keys(confusables).sort((x, y) => y.length - x.length)) {
    out = out.split(key).join(confusables[key]!);
  }
  return out.replace(/[^a-z0-9]/g, '');
}

/** Lookalike of a brand in brands.json: keyword contained in the host, or a small edit distance. */
export const R_LOOK: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    for (const url of ctx.chain) {
      const unicodeHost = domainToUnicode(url.hostname) || url.hostname;
      const labels = unicodeHost.split('.').slice(0, -1); // drop the TLD
      if (labels.length === 0) continue;
      const joined = normalise(labels.join(''), p.confusables);
      const parts = labels.flatMap((l) => l.split('-')).map((l) => normalise(l, p.confusables));

      for (const brand of ctx.brands) {
        if (hostMatchesAny(url, brand.officialDomains)) continue;
        const targets = [
          ...brand.keywords,
          ...brand.officialDomains.map((d) => d.split(':')[0]!.split('.')[0]!),
        ]
          .map((t) => normalise(t, p.confusables))
          .filter((t) => t.length >= p.minLabelLength);

        const matched = targets.some(
          (t) =>
            joined.includes(t) ||
            parts.some((part) => part.length >= p.minLabelLength && levenshtein(part, t) <= p.maxDistance),
        );
        if (matched) return ruleResult(def, true, { host: url.hostname, brand: brand.name });
      }
    }
    return ruleResult(def, false);
  },
};
