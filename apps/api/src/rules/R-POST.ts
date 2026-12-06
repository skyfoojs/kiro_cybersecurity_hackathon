import { z } from 'zod';
import { hostMatchesAny, tryParseUrl } from '../hosts';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ exfilHosts: z.array(z.string().min(1)) });

/** Same site = same host, or one is a subdomain of the other. */
function sameSite(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/**
 * R2: a form posts to another site, or any request or form goes to a chat webhook (Telegram, Discord…).
 * Relative and empty actions resolve to the page itself and never hit.
 */
export const R_POST: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    if (!ctx.page) return ruleResult(def, false);
    const here = ctx.finalUrl.hostname.toLowerCase();

    const targets: URL[] = [];
    for (const f of ctx.page.forms) {
      const u = tryParseUrl(new URL(f.action || '.', ctx.finalUrl).href);
      if (u && (u.protocol === 'http:' || u.protocol === 'https:')) targets.push(u);
    }
    const exfil = [...targets, ...ctx.page.requestUrls.flatMap((r) => tryParseUrl(r) ?? [])].find((u) => hostMatchesAny(u, p.exfilHosts));
    const other = targets.find((u) => !sameSite(u.hostname.toLowerCase(), here));
    const bad = exfil ?? other;
    return bad ? ruleResult(def, true, { host: bad.hostname.slice(0, 80) }) : ruleResult(def, false);
  },
};
