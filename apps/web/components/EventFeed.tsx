'use client';

import type { Language, RuleResult, SourceResult, SourceStatus } from '@safe-qr/shared';
import { localized, strings } from '@/lib/i18n';

const SOURCE_STYLE: Record<SourceStatus, string> = {
  malicious: 'bg-red-500/20 text-red-300',
  suspicious: 'bg-amber-500/20 text-amber-300',
  clean: 'bg-emerald-500/20 text-emerald-300',
  unknown: 'bg-slate-700 text-slate-300',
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
    <section className="space-y-4 rounded-3xl border border-white/10 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-300">{t.events}</h3>

      {notices.map((n, i) => (
        <p key={`n${i}`} className="rounded-2xl bg-sky-500/10 p-3 text-sm text-sky-300">
          {n}
        </p>
      ))}

      {thoughts.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs uppercase tracking-wide text-slate-500">{t.agent}</h4>
          <ul className="space-y-1 text-sm text-slate-300">
            {thoughts.map((th, i) => (
              <li key={`t${i}`}>🤖 {th}</li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h4 className="mb-1 text-xs uppercase tracking-wide text-slate-500">{t.rules}</h4>
        <ul className="space-y-1 text-sm">
          {hits.map((r) => (
            <li key={r.id} className="flex gap-2">
              <span aria-hidden>{r.block ? '⛔' : '🔴'}</span>
              <span>
                <span className="font-medium">{localized(r.label, lang)}</span>
                {r.detail && <span className="block text-slate-400">{localized(r.detail, lang)}</span>}
              </span>
            </li>
          ))}
          {passed.length > 0 && (
            <li className="text-slate-500">
              ✓ {passed.length} {t.passed}
            </li>
          )}
        </ul>
      </div>

      {sources.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs uppercase tracking-wide text-slate-500">{t.sources}</h4>
          <ul className="space-y-1.5 text-sm">
            {sources.map((s) => (
              <li key={s.name} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="font-medium">{s.name}</span>
                  {s.detail && <span className="block truncate text-slate-500">{s.detail}</span>}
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
