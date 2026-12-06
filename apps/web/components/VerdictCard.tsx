'use client';

import type { Language, LocalizedText, Risk, Verdict } from '@safe-qr/shared';
import { localized, strings } from '@/lib/i18n';
import { LockIcon } from './icons';

const STYLE: Record<Risk, { card: string; text: string; bar: string; track: string }> = {
  safe: { card: 'bg-safe-bg text-safe', text: 'text-safe', bar: 'bg-safe', track: 'bg-safe-bg' },
  suspicious: { card: 'bg-warn-bg text-warn', text: 'text-warn', bar: 'bg-warn', track: 'bg-warn-bg' },
  phishing: { card: 'bg-bad-bg text-bad', text: 'text-bad', bar: 'bg-bad', track: 'bg-bad-bg' },
  blocked: { card: 'bg-bad-bg text-bad', text: 'text-bad', bar: 'bg-bad', track: 'bg-bad-bg' },
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** One reason, in the user's chosen language only. */
function Reason({ reason, lang }: { reason: LocalizedText; lang: Language }) {
  return <p className="text-[13px] font-semibold leading-[19px]">{localized(reason, lang)}</p>;
}

/** Verdict, destination and the main reason. Text only: nothing here links to the scanned site. */
export function VerdictCard({ verdict, lang, cached }: { verdict: Verdict; lang: Language; cached?: boolean }) {
  const t = strings(lang);
  const s = STYLE[verdict.risk];
  const [first] = verdict.reasons;

  return (
    <div className="space-y-4">
      <section className={`rounded-xl px-4 py-[18px] ${s.card}`}>
        <h1 className="font-heading text-[39px] leading-[43px] tracking-[-0.027em]">{t.risk[verdict.risk]}</h1>
        <p className="mt-[7px] text-sm font-semibold leading-[21px]">{t.verdictHint[verdict.risk]}</p>
        {(verdict.mode === 'quick' || cached) && (
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold">
            {verdict.mode === 'quick' && <span className="rounded-[5px] bg-white/60 px-2.5 py-1">{t.quickCheck}</span>}
            {cached && <span className="rounded-[5px] bg-white/60 px-2.5 py-1">{t.cached}</span>}
          </div>
        )}
      </section>

      <p className="flex items-center gap-2 text-xs font-semibold leading-[18px]">
        <span className="shrink-0 text-muted">
          <LockIcon />
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {t.destination}: {hostOf(verdict.finalUrl)}
        </span>
      </p>

      {first && (
        <div className="space-y-2.5">
          <div className="h-px bg-line" />
          <h2 className="text-xs font-semibold text-muted">{t.reasons}</h2>
          <Reason reason={first} lang={lang} />
        </div>
      )}

      {verdict.mode === 'quick' && <p className="text-sm text-muted">{t.quickCheckHint}</p>}
    </div>
  );
}

/** Score card plus any further reasons: the first things shown under "technical details". */
export function RiskScore({ verdict, lang }: { verdict: Verdict; lang: Language }) {
  const t = strings(lang);
  const s = STYLE[verdict.risk];
  const rest = verdict.reasons.slice(1);
  const pct = Math.max(0, Math.min(100, verdict.meter));
  return (
    <>
      <div className="space-y-2 rounded-lg border border-line bg-card px-3.5 py-3">
        <div className="flex items-center justify-between gap-2.5">
          <p className="text-[13px] font-semibold">{t.meter}</p>
          <p className={`text-base font-semibold ${s.text}`}>{Math.round(pct)} / 100</p>
        </div>
        <div className={`h-[7px] overflow-hidden rounded ${s.track}`}>
          <div className={`h-full rounded ${s.bar}`} style={{ width: `${pct}%` }} />
        </div>
      </div>
      {rest.length > 0 && (
        <div className="space-y-2.5">
          <p className="text-[13px] font-semibold text-muted">{t.otherReasons}</p>
          {rest.map((r, i) => (
            <Reason key={i} reason={r} lang={lang} />
          ))}
        </div>
      )}
    </>
  );
}
