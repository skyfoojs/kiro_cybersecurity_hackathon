'use client';

import { useRef, useState, type ReactNode } from 'react';
import { HttpUrl, type Language, type Settings, type Verdict } from '@safe-qr/shared';
import { useScanStream, type ScanErrorCode } from '@/hooks/useScanStream';
import { strings } from '@/lib/i18n';
import { EventFeed } from './EventFeed';
import { BackIcon, ChevronIcon, ExternalIcon, ScanIcon } from './icons';
import { RedirectMap } from './RedirectMap';
import { SandboxScreen, type FrameSink } from './SandboxScreen';
import { PrimaryButton, Screen, SecondaryButton } from './Screen';
import { RiskMeter, VerdictCard } from './VerdictCard';

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function Spinner() {
  return <span aria-hidden className="h-5 w-5 animate-spin rounded-full border-2 border-accent/30 border-t-accent" />;
}

/** "Show technical details" toggle. Kept in the action area, as in the design. */
function DetailsToggle({ open, onToggle, lang }: { open: boolean; onToggle: () => void; lang: Language }) {
  const t = strings(lang);
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="flex h-[50px] w-full items-center justify-between rounded-xl border border-line bg-card px-4 text-[15px] font-medium hover:bg-white"
    >
      {open ? t.hideDetails : t.showDetails}
      <ChevronIcon up={open} />
    </button>
  );
}

/** "Open link" is the ONLY link to the scanned site, and only on a safe verdict. */
function OpenLink({ verdict, lang }: { verdict: Verdict; lang: Language }) {
  if (verdict.risk !== 'safe' || !HttpUrl.safeParse(verdict.finalUrl).success) return null;
  return (
    <a
      href={verdict.finalUrl}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-accent text-[15px] font-semibold text-ink hover:bg-accent-dark"
    >
      <ExternalIcon />
      {strings(lang).openLink}
    </a>
  );
}

function ResultActions({
  verdict,
  lang,
  open,
  onToggle,
  onReset,
}: {
  verdict: Verdict;
  lang: Language;
  open: boolean;
  onToggle: () => void;
  onReset: () => void;
}) {
  const t = strings(lang);
  const safe = verdict.risk === 'safe' && HttpUrl.safeParse(verdict.finalUrl).success;
  return (
    <>
      <DetailsToggle open={open} onToggle={onToggle} lang={lang} />
      <OpenLink verdict={verdict} lang={lang} />
      {safe ? (
        <SecondaryButton onClick={onReset}>
          <ScanIcon />
          {t.checkAnother}
        </SecondaryButton>
      ) : (
        <PrimaryButton onClick={onReset}>
          <ScanIcon />
          {t.checkAnother}
        </PrimaryButton>
      )}
    </>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <div className="mt-5 space-y-4 border-t border-line pt-5">{children}</div>;
}

/**
 * One scan over one WebSocket: "Checking…" until the verdict arrives, then the verdict.
 * Details hold everything technical. A cached result arrives on the same socket; a refused scan
 * (invalid, blocked, rate-limited, busy) shows its message with a way back.
 */
export function LiveScanView({
  url,
  deepScan,
  settings,
  onReset,
}: {
  url: string;
  deepScan: boolean;
  settings: Settings;
  onReset: () => void;
}) {
  const lang = settings.language;
  const t = strings(lang);
  const [open, setOpen] = useState(false);
  const frameSink = useRef<FrameSink | null>(null);
  // Frames arrive whether or not the sandbox screen is mounted right now (details closed, or the
  // "Checking…" → verdict screen switch remounts it). Keep the latest so it can be shown on mount.
  const lastFrame = useRef<string | null>(null);
  const stream = useScanStream({ url, deepScan }, (data) => {
    lastFrame.current = data;
    frameSink.current?.(data);
  });
  const { verdict, started } = stream;
  const cached = started?.cached ?? false;
  // What the server actually does (it may force a quick check); until it answers, what was asked for.
  const deepActive = started ? started.deepScan && !cached : deepScan;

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

  // Refused before it started (or the server was unreachable): nothing was checked.
  if (stream.error && !started && !verdict) {
    return (
      <Screen
        actions={
          <SecondaryButton onClick={onReset}>
            <ScanIcon />
            {t.scanAnother}
          </SecondaryButton>
        }
        center
      >
        <p className="rounded-xl bg-warn-bg p-4 text-sm text-warn">{errorText}</p>
      </Screen>
    );
  }

  // The sandbox canvas stays mounted (just hidden) so frames keep drawing while details are closed.
  const technical = (
    <div className={open || !verdict ? '' : 'hidden'}>
      <Panel>
        {deepActive && (
          <SandboxScreen
            domain={hostOf(verdict?.finalUrl ?? url)}
            lang={lang}
            interactive={settings.interactive && verdict?.risk === 'safe'}
            frameSink={frameSink}
            lastFrame={lastFrame}
            finished={stream.status === 'closed'}
            onInput={stream.send}
          />
        )}
        {verdict && <RiskMeter verdict={verdict} lang={lang} />}
        <RedirectMap hops={stream.hops.length > 0 ? stream.hops : (verdict?.hops ?? [])} lang={lang} />
        {!cached && (
          <EventFeed rules={stream.rules} sources={stream.sources} thoughts={stream.thoughts} notices={stream.notices} lang={lang} />
        )}
      </Panel>
    </div>
  );

  if (!verdict) {
    return (
      <Screen
        actions={
          <>
            <DetailsToggle open={open} onToggle={() => setOpen((v) => !v)} lang={lang} />
            <SecondaryButton onClick={onReset}>
              <BackIcon />
              {t.cancelScan}
            </SecondaryButton>
          </>
        }
        center={!open}
      >
        <div className="text-center">
          <h1 className="font-heading text-[34px] leading-tight">{t.checkingTitle}</h1>
          <div className="mx-auto mt-4 flex items-center justify-center gap-3 rounded-xl bg-accent-soft px-4 py-3 text-sm text-muted">
            <Spinner />
            {t.inspecting}
          </div>
          <p className="mt-4 text-sm text-muted">{t.notOpened}</p>
          <p className="mt-2 break-all text-sm font-semibold text-muted">{hostOf(url)}</p>
          {errorText && <p className="mt-4 rounded-xl bg-warn-bg p-3 text-sm text-warn">{errorText}</p>}
        </div>
        {open && technical}
      </Screen>
    );
  }

  return (
    <Screen actions={<ResultActions verdict={verdict} lang={lang} open={open} onToggle={() => setOpen((v) => !v)} onReset={onReset} />}>
      <VerdictCard verdict={verdict} lang={lang} cached={cached} />
      {technical}
    </Screen>
  );
}
