'use client';

import { useState, type ReactNode } from 'react';
import type { Language, RuleResult, SourceResult, SourceStatus } from '@safe-qr/shared';
import { localized, strings } from '@/lib/i18n';
import { ChevronIcon } from './icons';

type Tone = 'flagged' | 'clear' | 'idle';

const TONE: Record<Tone, string> = {
  flagged: 'bg-bad-bg text-bad',
  clear: 'bg-safe-bg text-safe',
  idle: 'bg-chip text-muted',
};

function Spinner() {
  return <span aria-hidden className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-muted" />;
}

/** Per-source answer: red = malicious, amber = suspicious, green = clean, grey = unknown. */
const SOURCE_LOOK: Record<SourceStatus, string> = {
  malicious: 'bg-bad-bg text-bad',
  suspicious: 'bg-warn-bg text-warn',
  clean: 'bg-safe-bg text-safe',
  unknown: 'bg-chip text-muted',
};

function Row({
  title,
  summary,
  status,
  tone,
  busy = false,
  children,
  defaultOpen = false,
}: {
  title: string;
  summary: string;
  status: string;
  tone: Tone;
  busy?: boolean;
  defaultOpen?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        onClick={() => children && setOpen((v) => !v)}
        aria-expanded={children ? open : undefined}
        className="flex w-full items-center gap-2 text-left"
      >
        {busy && <Spinner />}
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold leading-[18px]">{title}</span>
          <span className="block text-xs leading-[18px] text-muted">{summary}</span>
        </span>
        <span className={`shrink-0 rounded-[5px] px-[9px] py-[5px] text-[11px] font-semibold leading-4 ${TONE[tone]}`}>{status}</span>
        {children && <span className="shrink-0 text-muted"><ChevronIcon up={open} /></span>}
      </button>
      {open && children && <div className="mt-2.5 space-y-2 rounded-lg bg-card p-3 text-xs">{children}</div>}
    </div>
  );
}

/** What the scan did, in three plain lines. All text here is untrusted or server-provided: rendered as text only. */
export function ScanActivity({
  rules,
  sources,
  thoughts,
  notices,
  deepScan,
  finished,
  lang,
}: {
  rules: RuleResult[];
  sources: SourceResult[];
  thoughts: string[];
  notices: string[];
  deepScan: boolean;
  finished: boolean;
  lang: Language;
}) {
  const t = strings(lang);

  const hits = rules.filter((r) => r.hit);
  const rulesTone: Tone = hits.length > 0 ? 'flagged' : rules.length > 0 ? 'clear' : 'idle';
  const rulesStatus = hits.length > 0 ? t.flagged : rules.length > 0 ? t.clear : finished ? t.done : t.running;
  const rulesSummary =
    hits.length > 0
      ? hits.slice(0, 2).map((r) => localized(r.label, lang)).join(' · ')
      : rules.length > 0
        ? `${rules.length} ${t.checksPassed}`
        : t.noResultsYet;

  const bad = sources.filter((s) => s.status === 'malicious' || s.status === 'suspicious');
  const answered = sources.filter((s) => s.status !== 'unknown');
  const intelTone: Tone = bad.length > 0 ? 'flagged' : answered.length > 0 ? 'clear' : 'idle';
  const intelStatus =
    bad.length > 0 ? t.flagged : answered.length > 0 ? t.clear : sources.length > 0 || finished ? t.noData : t.waiting;
  const intelSummary =
    sources.length === 0
      ? t.noResultsYet
      : bad.length > 0
        ? bad.map((s) => s.name).join(', ')
        : `${answered.length} / ${sources.length} ${t.sourcesAnswered}`;

  return (
    <section className="space-y-2.5">
      <div className="h-px bg-line" />
      <h3 className="font-heading text-[23px] leading-7">{t.scanActivity}</h3>

      {notices.map((n, i) => (
        <p key={i} className="rounded-lg bg-sand p-3 text-xs text-muted">
          {n}
        </p>
      ))}

      <Row title={t.rules} summary={rulesSummary} status={rulesStatus} tone={rulesTone} busy={rules.length === 0 && !finished}>
        {rules.length > 0 && (
          <ul className="space-y-2">
            {hits.map((r) => (
              <li key={r.id}>
                <span className="font-semibold">{localized(r.label, lang)}</span>
                {r.detail && <span className="block text-muted">{localized(r.detail, lang)}</span>}
              </li>
            ))}
            <li className="text-muted">
              {rules.length - hits.length} {t.checksPassed}
            </li>
          </ul>
        )}
      </Row>

      <div className="h-px bg-line" />

      <Row title={t.sources} summary={intelSummary} status={intelStatus} tone={intelTone} busy={sources.length === 0 && !finished} defaultOpen>
        {sources.length > 0 && (
          <ul className="space-y-2">
            {sources.map((s) => (
              <li key={s.name} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="font-semibold">{s.name}</span>
                  {s.detail && <span className="block break-words text-muted">{s.detail}</span>}
                </span>
                <span className={`shrink-0 rounded-[5px] px-2 py-1 text-[11px] font-semibold ${SOURCE_LOOK[s.status]}`}>
                  {t.sourceStatus[s.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Row>

      {deepScan && (
        <>
          <div className="h-px bg-line" />
          <Row
            title={t.sandboxReview}
            summary={thoughts.length > 0 ? thoughts[thoughts.length - 1]! : t.noResultsYet}
            status={finished ? t.done : t.running}
            tone={finished ? 'clear' : 'idle'}
            busy={!finished}
          >
            {thoughts.length > 0 && (
              <ol className="space-y-1.5 text-muted">
                {thoughts.map((th, i) => (
                  <li key={i}>{th}</li>
                ))}
              </ol>
            )}
          </Row>
        </>
      )}
    </section>
  );
}
