'use client';

import { useEffect, useState } from 'react';
import type { Risk } from '@safe-qr/shared';
import { useSettings } from '@/hooks/useSettings';
import { clearHistory, loadHistory, type HistoryEntry } from '@/lib/history';
import { strings } from '@/lib/i18n';

const ICON: Record<Risk, string> = { safe: '✅', suspicious: '⚠️', phishing: '🚨', blocked: '⛔' };

export default function HistoryPage() {
  const { settings } = useSettings();
  const t = strings(settings.language);
  const [entries, setEntries] = useState<HistoryEntry[]>([]);

  useEffect(() => setEntries(loadHistory()), []);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t.history}</h1>
      <p className="text-sm text-slate-400">{t.historyNote}</p>
      {entries.length === 0 ? (
        <p className="rounded-2xl bg-slate-900 p-4 text-sm text-slate-400">{t.historyEmpty}</p>
      ) : (
        <>
          <ul className="divide-y divide-white/10 rounded-3xl border border-white/10 bg-slate-900">
            {entries.map((e, i) => (
              <li key={`${e.at}-${i}`} className="flex items-center gap-3 px-4 py-3">
                <span aria-hidden>{ICON[e.risk]}</span>
                <span className="min-w-0 flex-1 truncate">{e.host}</span>
                <span className="shrink-0 text-xs text-slate-500">{new Date(e.at).toLocaleTimeString()}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              clearHistory();
              setEntries([]);
            }}
            className="w-full rounded-2xl border border-white/10 py-3 text-sm text-slate-300 hover:bg-white/5"
          >
            {t.clearHistory}
          </button>
        </>
      )}
    </div>
  );
}
