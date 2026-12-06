'use client';

import type { Language, Risk, Verdict } from '@safe-qr/shared';
import { localized, strings } from '@/lib/i18n';
import { LockIcon } from './icons';

const STYLE: Record<Risk, { card: string; bar: string }> = {
  safe: { card: 'bg-safe-bg text-safe', bar: 'bg-safe' },
  suspicious: { card: 'bg-warn-bg text-warn', bar: 'bg-warn' },
  phishing: { card: 'bg-bad-bg text-bad', bar: 'bg-bad' },
  blocked: { card: 'bg-bad-bg text-bad', bar: 'bg-bad' },
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Verdict header, destination and the reasons. Text only: nothing here links to the scanned site. */
export function VerdictCard({ verdict, lang, cached }: { verdict: Verdict; lang: Language; cached?: boolean }) {
  const t = strings(lang);
  const s = STYLE[verdict.risk];

  return (
    <div>
      <section className={`rounded-2xl px-4 py-4 ${s.card}`}>
        <h1 className="font-heading text-[34px] leading-tight">{t.risk[verdict.risk]}</h1>
        <p className="mt-1 text-sm font-semibold">{t.verdictHint[verdict.risk]}</p>
        {(verdict.mode === 'quick' || cached) && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium">
            {verdict.mode === 'quick' && <span className="rounded-full bg-white/60 px-3 py-1">{t.quickCheck}</span>}
            {cached && <span className="rounded-full bg-white/60 px-3 py-1">{t.cached}</span>}
          </div>
        )}
      </section>

      <p className="mt-4 flex items-center gap-2 border-b border-line pb-4 text-[13px] font-semibold">
        <LockIcon />
        <span className="min-w-0 break-all">
          {t.destination}: {hostOf(verdict.finalUrl)}
        </span>
      </p>

      <h2 className="mt-4 text-xs font-semibold text-muted">{t.reasons}</h2>
      <ul className="mt-2 space-y-3">
        {verdict.reasons.map((r, i) => (
          <li key={i} className="text-sm">
            {localized(r, lang)}
          </li>
        ))}
      </ul>

      {verdict.mode === 'quick' && <p className="mt-4 text-sm text-muted">{t.quickCheckHint}</p>}
    </div>
  );
}

export function RiskMeter({ verdict, lang }: { verdict: Verdict; lang: Language }) {
  const t = strings(lang);
  const s = STYLE[verdict.risk];
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs text-muted">
        <span>{t.meter}</span>
        <span>{Math.round(verdict.meter)}/100</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-line">
        <div className={`h-full rounded-full ${s.bar}`} style={{ width: `${Math.max(0, Math.min(100, verdict.meter))}%` }} />
      </div>
    </div>
  );
}
