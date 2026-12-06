'use client';

import { HttpUrl, type Language, type Risk, type Verdict } from '@safe-qr/shared';
import { localized, strings } from '@/lib/i18n';

const STYLE: Record<Risk, { icon: string; card: string; bar: string }> = {
  safe: { icon: '✅', card: 'border-emerald-500/40 bg-emerald-500/10', bar: 'bg-emerald-500' },
  suspicious: { icon: '⚠️', card: 'border-amber-500/40 bg-amber-500/10', bar: 'bg-amber-500' },
  phishing: { icon: '🚨', card: 'border-red-500/50 bg-red-500/10', bar: 'bg-red-500' },
  blocked: { icon: '⛔', card: 'border-red-500/50 bg-red-500/10', bar: 'bg-red-600' },
};

export function VerdictCard({ verdict, lang, cached }: { verdict: Verdict; lang: Language; cached?: boolean }) {
  const t = strings(lang);
  const s = STYLE[verdict.risk];
  // "Open for real" is the ONLY link to the scanned site, and only on a safe verdict.
  const openUrl = verdict.risk === 'safe' && HttpUrl.safeParse(verdict.finalUrl).success ? verdict.finalUrl : null;

  return (
    <section className={`rounded-3xl border p-5 ${s.card}`}>
      <div className="flex items-center gap-3">
        <span aria-hidden className="text-4xl">{s.icon}</span>
        <div className="min-w-0">
          <h2 className="text-2xl font-bold">{t.risk[verdict.risk]}</h2>
          <p className="truncate text-sm text-slate-400">{verdict.finalUrl}</p>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1 flex justify-between text-xs text-slate-400">
          <span>{t.meter}</span>
          <span>{Math.round(verdict.meter)}/100</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-slate-800">
          <div className={`h-full rounded-full ${s.bar}`} style={{ width: `${Math.max(0, Math.min(100, verdict.meter))}%` }} />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        {verdict.mode === 'quick' && <span className="rounded-full bg-slate-800 px-3 py-1 text-amber-300">{t.quickCheck}</span>}
        {cached && <span className="rounded-full bg-slate-800 px-3 py-1 text-slate-300">{t.cached}</span>}
      </div>

      <h3 className="mt-4 text-sm font-semibold text-slate-300">{t.reasons}</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
        {verdict.reasons.map((r, i) => (
          <li key={i}>{localized(r, lang)}</li>
        ))}
      </ul>

      {verdict.mode === 'quick' && <p className="mt-3 text-sm text-slate-400">{t.quickCheckHint}</p>}

      {openUrl && (
        <a
          href={openUrl}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
          className="mt-4 block rounded-2xl bg-emerald-500 py-3 text-center font-semibold text-slate-950 hover:bg-emerald-400"
        >
          {t.openForReal} ↗
        </a>
      )}
    </section>
  );
}

export function VerdictSkeleton({ lang }: { lang: Language }) {
  return (
    <section className="animate-pulse rounded-3xl border border-white/10 bg-slate-900 p-5">
      <div className="flex items-center gap-3">
        <div className="h-10 w-10 rounded-full bg-slate-800" />
        <p className="font-medium text-slate-300">{strings(lang).inspecting}</p>
      </div>
      <div className="mt-4 h-2 rounded-full bg-slate-800" />
    </section>
  );
}
