'use client';

import { useState } from 'react';
import { ScanIcon } from '@/components/icons';
import { Scanner } from '@/components/Scanner';
import { SecondaryButton, Screen } from '@/components/Screen';
import { LiveScanView } from '@/components/ScanView';
import { useSettings } from '@/hooks/useSettings';
import { strings } from '@/lib/i18n';
import { classifyQr, type NonUrlReason } from '@/lib/qr';

type Phase =
  | { name: 'scan' }
  | { name: 'warn'; reason: NonUrlReason; raw: string }
  /** `id` remounts the view (= a new socket, a new scan) every time, even for the same URL. */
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
    // The scan itself starts over one WebSocket inside LiveScanView (cached results and refusals arrive there too).
    setPhase({ name: 'live', id: nextScanId++, url: qr.url, deepScan: settings.deepScan });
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
      return <Scanner lang={settings.language} onResult={onResult} />;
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
      return <LiveScanView key={phase.id} url={phase.url} deepScan={phase.deepScan} settings={settings} onReset={reset} />;
  }
}
