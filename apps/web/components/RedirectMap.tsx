'use client';

import type { Hop, Language } from '@safe-qr/shared';
import { strings } from '@/lib/i18n';

function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname !== '/' ? u.pathname : '');
  } catch {
    return url;
  }
}

function chipLabel(hop: Hop, finalLabel: string): string {
  if (hop.kind === 'final') return finalLabel;
  if (hop.kind === 'http') return hop.status !== null ? String(hop.status) : 'HTTP';
  return hop.kind === 'js' ? 'JS' : 'META';
}

export function RedirectMap({ hops, lang, finalUrl }: { hops: Hop[]; lang: Language; finalUrl?: string }) {
  const t = strings(lang);
  // A link with no redirects still shows its one (final) address.
  const list: Hop[] = hops.length > 0 ? hops : finalUrl ? [{ index: 0, url: finalUrl, status: null, kind: 'final' }] : [];
  if (list.length === 0) return null;
  const sorted = [...list].sort((a, b) => a.index - b.index);
  return (
    <section className="space-y-2.5">
      <div className="h-px bg-line" />
      <div className="flex items-center gap-2.5">
        <h3 className="flex-1 font-heading text-[23px] leading-7">{t.redirectMap}</h3>
        <span className="rounded-[5px] bg-chip px-[9px] py-[5px] text-[11px] font-semibold leading-4 text-muted">
          {sorted.length} {sorted.length === 1 ? t.hop : t.hops}
        </span>
      </div>
      <ol>
        {sorted.map((hop, i) => {
          const last = i === sorted.length - 1;
          return (
            <li key={hop.index} className="flex gap-2">
              {/* Number column with a line down to the next hop: a small timeline. */}
              <div className="flex w-5 shrink-0 flex-col items-center">
                <span className="text-[11px] font-semibold leading-[18px] text-muted">{String(i + 1).padStart(2, '0')}</span>
                {!last && <span aria-hidden className="mt-1 w-px flex-1 bg-line" />}
              </div>
              <div className={`flex min-w-0 flex-1 items-start gap-2 ${last ? '' : 'pb-3'}`}>
                {/* Plain text: the scanned URL is never a link. */}
                <span title={hop.url} className="min-w-0 flex-1 text-xs font-semibold leading-[18px] [overflow-wrap:anywhere]">
                  {hostOf(hop.url)}
                </span>
                <span className="shrink-0 rounded-[5px] bg-chip px-[9px] py-[5px] text-[11px] font-semibold leading-4 text-muted">
                  {chipLabel(hop, t.finalHop)}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
