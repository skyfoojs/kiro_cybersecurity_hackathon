'use client';

import { useState } from 'react';
import type { Verdict } from '@safe-qr/shared';
import { Scanner } from '@/components/Scanner';
import { CachedScanView, LiveScanView } from '@/components/ScanView';
import { useSettings } from '@/hooks/useSettings';
import { ScanError, startScan } from '@/lib/api';
import { strings } from '@/lib/i18n';
import { classifyQr, type NonUrlReason } from '@/lib/qr';

type Phase =
  | { name: 'scan' }
  | { name: 'starting'; url: string }
  | { name: 'warn'; reason: NonUrlReason; raw: string }
  | { name: 'live'; url: string; sessionId: string; deepScan: boolean }
  | { name: 'cached'; url: string; verdict: Verdict }
  | { name: 'error'; message: string };

export default function HomePage() {
  const { settings } = useSettings();
  const t = strings(settings.language);
  const [phase, setPhase] = useState<Phase>({ name: 'scan' });

  const onResult = async (raw: string) => {
    const qr = classifyQr(raw);
    if (qr.kind === 'non-url') {
      setPhase({ name: 'warn', reason: qr.reason, raw: qr.raw });
      return;
    }
    setPhase({ name: 'starting', url: qr.url });
    try {
      const res = await startScan(qr.url, settings.deepScan);
      if (res.cached) setPhase({ name: 'cached', url: qr.url, verdict: res.verdict });
      else setPhase({ name: 'live', url: qr.url, sessionId: res.sessionId, deepScan: res.deepScan });
    } catch (err) {
      const status = err instanceof ScanError ? err.status : -1;
      const message =
        status === 0
          ? t.errors.network
          : status === 429
            ? t.errors.rateLimited
            : status === 400
              ? t.errors.blocked
              : t.errors.generic;
      setPhase({ name: 'error', message });
    }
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
          <Scanner lang={settings.language} onResult={(raw) => void onResult(raw)} />
        </div>
      );
    case 'starting':
      return (
        <div className="space-y-4">
          <section className="animate-pulse rounded-3xl border border-white/10 bg-slate-900 p-5">
            <p className="font-medium">{t.inspecting}</p>
            <p className="mt-1 break-all text-sm text-slate-400">{phase.url}</p>
          </section>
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
          <LiveScanView key={phase.sessionId} sessionId={phase.sessionId} url={phase.url} deepScan={phase.deepScan} settings={settings} />
          {againButton}
        </div>
      );
    case 'cached':
      return (
        <div className="space-y-4">
          <CachedScanView verdict={phase.verdict} settings={settings} />
          {againButton}
        </div>
      );
    case 'error':
      return (
        <div className="space-y-4">
          <p className="rounded-2xl bg-amber-500/10 p-4 text-sm text-amber-300">{phase.message}</p>
          {againButton}
        </div>
      );
  }
}
