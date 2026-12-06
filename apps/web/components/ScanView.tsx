'use client';

import { useEffect, useRef } from 'react';
import type { Settings } from '@safe-qr/shared';
import { useScanStream, type ScanErrorCode } from '@/hooks/useScanStream';
import { addHistory } from '@/lib/history';
import { strings } from '@/lib/i18n';
import { EventFeed } from './EventFeed';
import { RedirectMap } from './RedirectMap';
import { SandboxScreen, type FrameSink } from './SandboxScreen';
import { VerdictCard, VerdictSkeleton } from './VerdictCard';

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * One scan over one WebSocket: Verdict (or skeleton) → SandboxScreen (deep only) → RedirectMap → EventFeed.
 * A cached result shows the verdict and redirect map straight away.
 */
export function LiveScanView({ url, deepScan, settings }: { url: string; deepScan: boolean; settings: Settings }) {
  const lang = settings.language;
  const t = strings(lang);
  const frameSink = useRef<FrameSink | null>(null);
  const stream = useScanStream({ url, deepScan }, (data) => frameSink.current?.(data));
  const { verdict, started } = stream;

  useEffect(() => {
    if (verdict) addHistory(verdict.finalUrl, verdict.risk);
  }, [verdict]);

  const errorTextFor: Record<ScanErrorCode, string> = {
    network: t.errors.network,
    connection: t.errors.connection,
    invalid: t.errors.invalid,
    blocked: t.errors.blocked,
    rate_limited: t.errors.rateLimited,
    busy: t.errors.busy,
    server: t.errors.generic,
  };
  const errorText = stream.error ? errorTextFor[stream.error] : null;
  const refused = stream.error !== null && started === null;

  if (refused) {
    return <p className="rounded-2xl bg-amber-500/10 p-4 text-sm text-amber-300">{errorText}</p>;
  }

  return (
    <div className="space-y-4">
      {verdict ? <VerdictCard verdict={verdict} lang={lang} cached={started?.cached ?? false} /> : <VerdictSkeleton lang={lang} />}
      {errorText && !verdict && <p className="rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-300">{errorText}</p>}
      {started?.deepScan && !started.cached && (
        <SandboxScreen
          domain={hostOf(verdict?.finalUrl ?? url)}
          lang={lang}
          interactive={settings.interactive && verdict?.risk === 'safe'}
          frameSink={frameSink}
          onInput={stream.send}
        />
      )}
      <RedirectMap hops={stream.hops.length > 0 ? stream.hops : (verdict?.hops ?? [])} lang={lang} />
      {!started?.cached && (
        <EventFeed rules={stream.rules} sources={stream.sources} thoughts={stream.thoughts} notices={stream.notices} lang={lang} />
      )}
    </div>
  );
}
