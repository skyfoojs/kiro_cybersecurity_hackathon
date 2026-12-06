'use client';

import type { Hop, Language } from '@safe-qr/shared';
import { strings } from '@/lib/i18n';

const KIND: Record<Hop['kind'], string> = { http: 'HTTP', meta: 'META', js: 'JS', final: '●' };

export function RedirectMap({ hops, lang }: { hops: Hop[]; lang: Language }) {
  if (hops.length === 0) return null;
  const sorted = [...hops].sort((a, b) => a.index - b.index);
  return (
    <section className="rounded-2xl border border-line bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-ink">{strings(lang).redirectMap}</h3>
      <ol className="space-y-2">
        {sorted.map((hop) => (
          <li key={hop.index} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span
                className={`grid h-6 w-6 place-items-center rounded-full text-[10px] font-bold ${hop.kind === 'final' ? 'bg-safe text-white' : hop.kind === 'http' ? 'bg-line' : 'bg-warn text-white'}`}
              >
                {hop.index}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex gap-2 text-xs text-muted">
                <span>{KIND[hop.kind]}</span>
                {hop.status !== null && <span>{hop.status}</span>}
              </div>
              <p className="break-all text-sm">{hop.url}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
