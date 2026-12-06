import { z } from 'zod';
import net from 'node:net';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({
  maxAgeDays: z.number().int().positive(),
  rdapBase: z.string().url(),
  timeoutMs: z.number().int().positive(),
  /** Labels such as "com" in "example.com.my": the registrable domain then has three labels. */
  secondLevelLabels: z.array(z.string().min(1)),
  /** Hosts under these never get a lookup (demo and reserved names). */
  skipSuffixes: z.array(z.string().min(1)),
});
type P = z.infer<typeof Params>;

const RdapDomain = z.object({
  events: z.array(z.object({ eventAction: z.string(), eventDate: z.string() })),
});

const MAX_REDIRECTS = 3;
const CACHE_TTL_MS = 3_600_000;
const cache = new Map<string, { at: number; days: number | null }>();

/** Registrable domain by a small heuristic (no public-suffix dependency). null = nothing to look up. */
export function registrableDomain(host: string, p: Pick<P, 'secondLevelLabels' | 'skipSuffixes'>): string | null {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (net.isIP(h.replace(/^\[|\]$/g, '')) || !h.includes('.')) return null;
  const labels = h.split('.');
  const tld = labels[labels.length - 1]!;
  if (p.skipSuffixes.includes(tld)) return null;
  const sld = labels[labels.length - 2]!;
  const take = tld.length === 2 && p.secondLevelLabels.includes(sld) && labels.length >= 3 ? 3 : 2;
  return labels.slice(-take).join('.');
}

/** Age in whole days from an RDAP domain object, or null if it has no valid registration event. */
export function ageDaysFromRdap(raw: unknown, now = Date.now()): number | null {
  const parsed = RdapDomain.safeParse(raw);
  if (!parsed.success) return null;
  const ev = parsed.data.events.find((e) => e.eventAction === 'registration');
  const t = ev ? Date.parse(ev.eventDate) : NaN;
  if (Number.isNaN(t) || t > now) return null;
  return Math.floor((now - t) / 86_400_000);
}

/** One RDAP lookup. rdap.org redirects to the registry, so follow a few https redirects by hand. */
async function fetchRdap(domain: string, p: P): Promise<unknown> {
  let url = new URL(encodeURIComponent(domain), p.rdapBase.endsWith('/') ? p.rdapBase : `${p.rdapBase}/`);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { accept: 'application/rdap+json, application/json' },
      signal: AbortSignal.timeout(p.timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return null;
      url = new URL(loc, url);
      if (url.protocol !== 'https:') return null;
      continue;
    }
    return res.ok ? await res.json() : null;
  }
  return null;
}

/**
 * R1: the domain was registered less than params.maxAgeDays ago (RDAP).
 * Any lookup problem = no hit: unknown, never reassurance and never a penalty.
 * On a free-host subdomain this measures the platform's age, not the attacker's (see R-FREEHOST).
 */
export const R_AGE: RuleHandler = {
  params: Params,
  async run(ctx, def) {
    const p = Params.parse(def.params);
    const domain = registrableDomain(ctx.finalUrl.hostname, p);
    if (!domain) return ruleResult(def, false);

    const hit = cache.get(domain);
    let days: number | null;
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) days = hit.days;
    else {
      try {
        days = ageDaysFromRdap(await fetchRdap(domain, p));
      } catch {
        days = null;
      }
      cache.set(domain, { at: Date.now(), days });
    }
    return days !== null && days < p.maxAgeDays ? ruleResult(def, true, { days }) : ruleResult(def, false);
  },
};
