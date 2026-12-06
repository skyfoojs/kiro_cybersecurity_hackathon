import { z } from 'zod';
import { snippet } from './text';
import { ruleResult, type RuleHandler } from './types';

const Regex = z.string().min(1).refine((s) => {
  try {
    new RegExp(s, 'i');
    return true;
  } catch {
    return false;
  }
}, 'invalid regular expression');
const Params = z.object({ patterns: z.array(Regex).min(1) });

/**
 * R2: text aimed at AI scanners, or "this site is safe" claims.
 * Runs on visible text, hidden text, title, meta, alt/aria texts and comments: hidden text is evidence, not noise.
 * Pure code on the page text. The LLM is not involved, so page text cannot talk its way past it.
 */
export const R_INJECT: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const page = ctx.page;
    if (!page) return ruleResult(def, false);
    const regexes = p.patterns.map((s) => new RegExp(s, 'i'));
    const sources = [page.visibleText, page.title, ...page.hiddenText, ...page.metaTexts, ...page.comments];
    for (const text of sources) {
      for (const re of regexes) {
        const m = re.exec(text);
        if (m) return ruleResult(def, true, { snippet: snippet(m[0]) });
      }
    }
    return ruleResult(def, false);
  },
};
