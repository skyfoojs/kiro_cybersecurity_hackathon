'use client';

import { useRef, useState, type ReactNode } from 'react';
import { HttpUrl, type Language, type Settings, type Verdict } from '@safe-qr/shared';
import { useScanStream } from '@/hooks/useScanStream';
import { strings } from '@/lib/i18n';
import { BackIcon, ChevronIcon, ExternalIcon, ScanIcon } from './icons';
import { RedirectMap } from './RedirectMap';
import { SandboxScreen, type FrameSink } from './SandboxScreen';
import { PrimaryButton, Screen, SecondaryButton } from './Screen';
import { ScanActivity } from './ScanActivity';
import { RiskScore, VerdictCard } from './VerdictCard';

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
  return <div className="mt-5 space-y-3">{children}</div>;
}

/** Live scan: "Checking…" until the verdict arrives, then the verdict. Details hold everything technical. */
export function LiveScanView({
  sessionId,
  url,
  deepScan,
  settings,
  onReset,
}: {
  sessionId: string;
  url: string;
  deepScan: boolean;
  settings: Settings;
  onReset: () => void;
}) {
  const lang = settings.language;
  const t = strings(lang);
  const [open, setOpen] = useState(false);
  const frameSink = useRef<FrameSink | null>(null);
  const stream = useScanStream(sessionId, (data) => frameSink.current?.(data));
  const { verdict } = stream;

  const errorText = stream.error
    ? stream.error === 'connection'
      ? t.errors.connection
      : t.errors.generic
    : null;

  // The sandbox canvas stays mounted (just hidden) so frames keep drawing while details are closed.
  const technical = (
    <div className={open ? '' : 'hidden'}>
      <Panel>
        {verdict && <RiskScore verdict={verdict} lang={lang} />}
        {deepScan && (
          <SandboxScreen
            lang={lang}
            ended={Boolean(verdict)}
            interactive={settings.interactive && verdict?.risk === 'safe'}
            frameSink={frameSink}
            onInput={stream.send}
          />
        )}
        <RedirectMap hops={stream.hops} lang={lang} finalUrl={verdict?.finalUrl} />
        <ScanActivity
          rules={stream.rules}
          sources={stream.sources}
          thoughts={stream.thoughts}
          notices={stream.notices}
          deepScan={deepScan}
          finished={Boolean(verdict)}
          lang={lang}
        />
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
        {technical}
      </Screen>
    );
  }

  return (
    <Screen actions={<ResultActions verdict={verdict} lang={lang} open={open} onToggle={() => setOpen((v) => !v)} onReset={onReset} />}>
      <VerdictCard verdict={verdict} lang={lang} />
      {technical}
    </Screen>
  );
}

export function CachedScanView({ verdict, settings, onReset }: { verdict: Verdict; settings: Settings; onReset: () => void }) {
  const lang = settings.language;
  const [open, setOpen] = useState(false);
  return (
    <Screen actions={<ResultActions verdict={verdict} lang={lang} open={open} onToggle={() => setOpen((v) => !v)} onReset={onReset} />}>
      <VerdictCard verdict={verdict} lang={lang} cached />
      {open && (
        <Panel>
          <RiskScore verdict={verdict} lang={lang} />
          <RedirectMap hops={verdict.hops} lang={lang} finalUrl={verdict.finalUrl} />
        </Panel>
      )}
    </Screen>
  );
}
