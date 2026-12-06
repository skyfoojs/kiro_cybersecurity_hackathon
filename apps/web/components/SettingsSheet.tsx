'use client';

import type { Language } from '@safe-qr/shared';
import { useSettings } from '@/hooks/useSettings';
import { strings } from '@/lib/i18n';
import { Toggle } from './Toggle';

/** Bottom sheet positioned `absolute` inside the AppShell column, never across the window. */
export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, update } = useSettings();
  const t = strings(settings.language);

  return (
    <div className={`absolute inset-0 z-30 ${open ? '' : 'pointer-events-none'}`} inert={!open}>
      <div
        className={`absolute inset-0 bg-black/60 transition-opacity ${open ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t.settings}
        className={`absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-white/10 bg-slate-900 px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3 transition-transform duration-300 ${open ? 'translate-y-0' : 'translate-y-full'}`}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-600" />
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t.settings}</h2>
          <button type="button" onClick={onClose} className="rounded-full px-3 py-1 text-sm text-slate-300 hover:bg-white/10">
            {t.close}
          </button>
        </div>

        <div className="divide-y divide-white/10">
          <Toggle label={t.deepScan} hint={t.deepScanHint} checked={settings.deepScan} onChange={(v) => update({ deepScan: v })} />
          <div className="flex items-center justify-between py-3">
            <span className="font-medium">{t.language}</span>
            <div className="flex rounded-full bg-slate-800 p-1 text-sm">
              {(['en', 'bm'] as const satisfies readonly Language[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => update({ language: lang })}
                  className={`rounded-full px-4 py-1 ${settings.language === lang ? 'bg-emerald-500 text-slate-950' : 'text-slate-300'}`}
                >
                  {lang.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <Toggle
            label={t.interactive}
            hint={t.interactiveHint}
            checked={settings.interactive}
            onChange={(v) => update({ interactive: v })}
          />
        </div>
        <p className="mt-3 text-xs text-slate-500">{t.appliesNextScan}</p>
      </section>
    </div>
  );
}
