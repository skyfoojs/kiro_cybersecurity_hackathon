'use client';

import { useState } from 'react';
import { Scanner } from '@/components/Scanner';
import { LiveScanView } from '@/components/ScanView';
import { useSettings } from '@/hooks/useSettings';
import { strings } from '@/lib/i18n';
import { classifyQr, type NonUrlReason } from '@/lib/qr';

type Phase =
  | { name: 'scan' }
  | { name: 'warn'; reason: NonUrlReason; raw: string }
  /** `id` remounts the view (= a new socket) for every scan, even of the same URL. */
  | { name: 'live'; id: number; url: string; deepScan: boolean };

let nextScanId = 1;

export default function HomePage() {
  const { settings } = useSettings();
  const t = strings(settings.language);
  const [phase, setPhase] = useState<Phase>({ name: 'scan' });

  const onResult = (raw: string) => {
    const qr = classifyQr(raw);
    if (qr.kind === 'non-url') {
      setPhase({ name: 'warn', reason: qr.reason, raw: qr.raw });
      return;
    }
    // Deep Scan is read from settings when the scan starts; the server may still force a quick check.
    setPhase({ name: 'live', id: nextScanId++, url: qr.url, deepScan: settings.deepScan });
  };

  const reset = () => setPhase({ name: 'scan' });

  const againButton = (
    <button
      type="button"
      onClick={reset}
      className="w-full rounded-2xl border border-white/10 bg-slate-900 py-3 font-medium hover:bg-slate-800"
    >
      {t.scanAnother}
    </button>
  );

  switch (phase.name) {
    case 'scan':
      return (
        <div className="space-y-4">
          <p className="text-sm text-slate-400">{t.tagline}</p>
          <Scanner lang={settings.language} onResult={onResult} />
        </div>
      );
    case 'warn':
      return (
        <div className="space-y-4">
          <section className="rounded-3xl border border-amber-500/40 bg-amber-500/10 p-5">
            <h2 className="text-lg font-bold">⚠️ {t.warnTitle}</h2>
            <p className="mt-2 text-sm">{t.nonUrl[phase.reason]}</p>
            <p className="mt-3 text-sm text-slate-400">{t.warnBody}</p>
            {/* Plain text only. Never turned into a link. */}
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-slate-950 p-3 text-xs text-slate-300">
              {phase.raw.slice(0, 1000)}
            </pre>
          </section>
          {againButton}
        </div>
      );
    case 'live':
      return (
        <div className="space-y-4">
          <LiveScanView key={phase.id} url={phase.url} deepScan={phase.deepScan} settings={settings} />
          {againButton}
        </div>
      );
  }
}
