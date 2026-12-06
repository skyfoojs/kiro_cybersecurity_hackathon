'use client';

import { useState, type ReactNode } from 'react';
import { useSettings } from '@/hooks/useSettings';
import { strings } from '@/lib/i18n';
import { BottomNav } from './BottomNav';
import { SettingsSheet } from './SettingsSheet';

/**
 * Always a phone-width app: a centred 430px column. On wider screens the dark
 * body background shows as bars on both sides. Sheets live INSIDE this column.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { settings } = useSettings();
  const t = strings(settings.language);

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed left-8 top-8 hidden select-none text-sm font-semibold tracking-widest text-neutral-700 min-[900px]:block"
      >
        SAFEQR
      </div>

      <div className="relative mx-auto flex h-dvh min-h-dvh w-full max-w-[430px] flex-col overflow-hidden bg-slate-950 text-slate-100 min-[431px]:shadow-2xl min-[431px]:shadow-black/60 min-[431px]:ring-1 min-[431px]:ring-white/10">
        <header className="z-10 flex shrink-0 items-center justify-between border-b border-white/10 bg-slate-950/90 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] backdrop-blur">
          <div className="flex items-center gap-2">
            <span aria-hidden className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-500 text-slate-950">
              🛡️
            </span>
            <span className="text-lg font-bold tracking-tight">SafeQR</span>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="grid h-10 w-10 place-items-center rounded-full text-xl hover:bg-white/10"
            aria-label={t.settings}
          >
            ⚙️
          </button>
        </header>

        <main className="flex-1 overflow-y-auto overscroll-contain px-4 py-4">{children}</main>

        <BottomNav onOpenSettings={() => setSettingsOpen(true)} />

        <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      </div>
    </>
  );
}
