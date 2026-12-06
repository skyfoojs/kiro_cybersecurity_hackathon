'use client';

import type { Hop, Language } from '@safe-qr/shared';
import { strings } from '@/lib/i18n';

const KIND: Record<Hop['kind'], string> = { http: 'HTTP', meta: 'META', js: 'JS', final: '●' };

export function RedirectMap({ hops, lang }: { hops: Hop[]; lang: Language }) {
  if (hops.length === 0) return null;
  const sorted = [...hops].sort((a, b) => a.index - b.index);
  return (
    <section className="rounded-3xl border border-white/10 bg-slate-900 p-4">
      <h3 className="mb-3 text-sm font-semibold text-slate-300">{strings(lang).redirectMap}</h3>
      <ol className="space-y-2">
        {sorted.map((hop) => (
          <li key={hop.index} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span
                className={`grid h-6 w-6 place-items-center rounded-full text-[10px] font-bold ${hop.kind === 'final' ? 'bg-emerald-500 text-slate-950' : hop.kind === 'http' ? 'bg-slate-700' : 'bg-amber-500 text-slate-950'}`}
              >
                {hop.index}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex gap-2 text-xs text-slate-400">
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
