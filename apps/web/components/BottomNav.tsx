'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useSettings } from '@/hooks/useSettings';
import { strings } from '@/lib/i18n';

export function BottomNav({ onOpenSettings }: { onOpenSettings: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const { settings } = useSettings();
  const t = strings(settings.language);

  const item = (active: boolean) =>
    `flex flex-1 flex-col items-center gap-0.5 py-2 text-xs ${active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'}`;

  return (
    <nav className="z-10 flex shrink-0 border-t border-white/10 bg-slate-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <button type="button" className={item(pathname === '/')} onClick={() => router.push('/')}>
        <span aria-hidden className="text-lg">📷</span>
        {t.scan}
      </button>
      <button type="button" className={item(pathname === '/history')} onClick={() => router.push('/history')}>
        <span aria-hidden className="text-lg">🕘</span>
        {t.history}
      </button>
      <button type="button" className={item(false)} onClick={onOpenSettings}>
        <span aria-hidden className="text-lg">⚙️</span>
        {t.settings}
      </button>
    </nav>
  );
}
