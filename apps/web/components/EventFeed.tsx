'use client';

import type { Language, RuleResult, SourceResult, SourceStatus } from '@safe-qr/shared';
import { localized, strings } from '@/lib/i18n';

const SOURCE_STYLE: Record<SourceStatus, string> = {
  malicious: 'bg-bad-bg text-bad',
  suspicious: 'bg-warn-bg text-warn',
  clean: 'bg-safe-bg text-safe',
  unknown: 'bg-line text-ink',
};

/** All text here is untrusted or server-provided: rendered as plain text only. */
export function EventFeed({
  rules,
  sources,
  thoughts,
  notices,
  lang,
}: {
  rules: RuleResult[];
  sources: SourceResult[];
  thoughts: string[];
  notices: string[];
  lang: Language;
}) {
  const t = strings(lang);
  const hits = rules.filter((r) => r.hit);
  const passed = rules.filter((r) => !r.hit);

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-card p-4">
      <h3 className="text-sm font-semibold text-ink">{t.events}</h3>

      {notices.map((n, i) => (
        <p key={`n${i}`} className="rounded-2xl bg-accent-soft p-3 text-sm text-muted">
          {n}
        </p>
      ))}

      {thoughts.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs uppercase tracking-wide text-muted">{t.agent}</h4>
          <ul className="space-y-1 text-sm text-ink">
            {thoughts.map((th, i) => (
              <li key={`t${i}`}>🤖 {th}</li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h4 className="mb-1 text-xs uppercase tracking-wide text-muted">{t.rules}</h4>
        <ul className="space-y-1 text-sm">
          {hits.map((r) => (
            <li key={r.id} className="flex gap-2">
              <span aria-hidden>{r.block ? '⛔' : '🔴'}</span>
              <span>
                <span className="font-medium">{localized(r.label, lang)}</span>
                {r.detail && <span className="block text-muted">{localized(r.detail, lang)}</span>}
              </span>
            </li>
          ))}
          {passed.length > 0 && (
            <li className="text-muted">
              ✓ {passed.length} {t.passed}
            </li>
          )}
        </ul>
      </div>

      {sources.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs uppercase tracking-wide text-muted">{t.sources}</h4>
          <ul className="space-y-1.5 text-sm">
            {sources.map((s) => (
              <li key={s.name} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="font-medium">{s.name}</span>
                  {s.detail && <span className="block truncate text-muted">{s.detail}</span>}
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${SOURCE_STYLE[s.status]}`}>{s.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
