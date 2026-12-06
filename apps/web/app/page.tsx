'use client';

import { useState } from 'react';
import type { Verdict } from '@safe-qr/shared';
import { ScanIcon } from '@/components/icons';
import { Scanner } from '@/components/Scanner';
import { SecondaryButton, Screen } from '@/components/Screen';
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
    <SecondaryButton onClick={reset}>
      <ScanIcon />
      {t.scanAnother}
    </SecondaryButton>
  );

  switch (phase.name) {
    case 'scan':
      return <Scanner lang={settings.language} onResult={(raw) => void onResult(raw)} />;
    case 'starting':
      return (
        <Screen center>
          <div className="text-center">
            <h1 className="font-heading text-[34px] leading-tight">{t.checkingTitle}</h1>
            <p className="mt-4 text-sm text-muted">{t.notOpened}</p>
            <p className="mt-2 break-all text-sm font-semibold text-muted">{phase.url}</p>
          </div>
        </Screen>
      );
    case 'warn':
      return (
        <Screen actions={againButton}>
          <section className="rounded-2xl bg-warn-bg px-4 py-4 text-warn">
            <h1 className="font-heading text-[28px] leading-tight">{t.warnTitle}</h1>
            <p className="mt-2 text-sm font-semibold">{t.nonUrl[phase.reason]}</p>
          </section>
          <p className="mt-4 text-sm text-muted">{t.warnBody}</p>
          {/* Plain text only. Never turned into a link. */}
          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-line bg-card p-3 text-xs text-ink">
            {phase.raw.slice(0, 1000)}
          </pre>
        </Screen>
      );
    case 'live':
      return (
        <LiveScanView
          key={phase.sessionId}
          sessionId={phase.sessionId}
          url={phase.url}
          deepScan={phase.deepScan}
          settings={settings}
          onReset={reset}
        />
      );
    case 'cached':
      return <CachedScanView verdict={phase.verdict} settings={settings} onReset={reset} />;
    case 'error':
      return (
        <Screen actions={againButton} center>
          <p className="rounded-xl bg-warn-bg p-4 text-sm text-warn">{phase.message}</p>
        </Screen>
      );
  }
}
