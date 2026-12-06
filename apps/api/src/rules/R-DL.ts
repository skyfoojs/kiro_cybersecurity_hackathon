import { z } from 'zod';
import { snippet } from './text';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ extensions: z.array(z.string().regex(/^\.[a-z0-9]+$/i)).min(1) });

/** R2: the page triggers a download of an app or program. The download itself is blocked in the sandbox; only its name is reported. */
export const R_DL: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const exts = p.extensions.map((e) => e.toLowerCase());
    const file = ctx.page?.downloads.find((d) => {
      const name = d.toLowerCase().split(/[?#]/)[0] ?? '';
      return exts.some((e) => name.endsWith(e));
    });
    return file ? ruleResult(def, true, { file: snippet(file) }) : ruleResult(def, false);
  },
};
