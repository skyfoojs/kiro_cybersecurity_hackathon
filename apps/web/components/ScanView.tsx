'use client';

import { useEffect, useRef } from 'react';
import type { Settings, Verdict } from '@safe-qr/shared';
import { useScanStream } from '@/hooks/useScanStream';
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

/** Live scan: Verdict (or skeleton) → SandboxScreen (deep only) → RedirectMap → EventFeed. */
export function LiveScanView({
  sessionId,
  url,
  deepScan,
  settings,
}: {
  sessionId: string;
  url: string;
  deepScan: boolean;
  settings: Settings;
}) {
  const lang = settings.language;
  const t = strings(lang);
  const frameSink = useRef<FrameSink | null>(null);
  const stream = useScanStream(sessionId, (data) => frameSink.current?.(data));
  const { verdict } = stream;

  useEffect(() => {
    if (verdict) addHistory(verdict.finalUrl, verdict.risk);
  }, [verdict]);

  const errorText = stream.error
    ? stream.error === 'connection'
      ? t.errors.connection
      : t.errors.generic
    : null;

  return (
    <div className="space-y-4">
      {verdict ? <VerdictCard verdict={verdict} lang={lang} /> : <VerdictSkeleton lang={lang} />}
      {errorText && !verdict && <p className="rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-300">{errorText}</p>}
      {deepScan && (
        <SandboxScreen
          domain={hostOf(verdict?.finalUrl ?? url)}
          lang={lang}
          interactive={settings.interactive && verdict?.risk === 'safe'}
          frameSink={frameSink}
          onInput={stream.send}
        />
      )}
      <RedirectMap hops={stream.hops} lang={lang} />
      <EventFeed rules={stream.rules} sources={stream.sources} thoughts={stream.thoughts} notices={stream.notices} lang={lang} />
    </div>
  );
}

export function CachedScanView({ verdict, settings }: { verdict: Verdict; settings: Settings }) {
  useEffect(() => {
    addHistory(verdict.finalUrl, verdict.risk);
  }, [verdict]);
  return (
    <div className="space-y-4">
      <VerdictCard verdict={verdict} lang={settings.language} cached />
      <RedirectMap hops={verdict.hops} lang={settings.language} />
    </div>
  );
}
