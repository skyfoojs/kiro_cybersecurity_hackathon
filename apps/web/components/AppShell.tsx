'use client';

import { useState, type ReactNode } from 'react';
import { useSettings } from '@/hooks/useSettings';
import { strings } from '@/lib/i18n';
import { GearIcon } from './icons';
import { SettingsSheet } from './SettingsSheet';

/**
 * Always a phone-width app: a centred 430px column. On wider screens the dark
 * body background shows as bars on both sides. Sheets live INSIDE this column.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { settings } = useSettings();
  const t = strings(settings.language);

  const iconButton = 'grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-black/5 hover:text-ink';

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed left-8 top-8 hidden select-none font-heading text-lg tracking-wide text-line/40 min-[900px]:block"
      >
        QRSper
      </div>

      <div className="relative mx-auto flex h-dvh min-h-dvh w-full max-w-[430px] flex-col overflow-hidden bg-cream text-ink min-[431px]:shadow-2xl min-[431px]:shadow-black/60">
        <nav className="absolute inset-x-0 top-0 z-20 flex items-center justify-between px-3 pt-[calc(env(safe-area-inset-top)+0.5rem)]">
          <span />
          <button type="button" onClick={() => setSettingsOpen(true)} className={iconButton} aria-label={t.settings}>
            <GearIcon />
          </button>
        </nav>

        <main className="min-h-0 flex-1 overflow-hidden">{children}</main>

        <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      </div>
    </>
  );
}
