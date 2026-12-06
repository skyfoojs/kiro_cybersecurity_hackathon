'use client';

import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '@safe-qr/shared';
import { loadSettings, saveSettings, subscribeSettings } from '@/lib/settings';

/** SSR-safe: renders defaults first, then reads localStorage in an effect. */
export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const sync = () => setSettings(loadSettings());
    sync();
    setLoaded(true);
    return subscribeSettings(sync);
  }, []);

  const update = useCallback((patch: Partial<Settings>) => {
    saveSettings({ ...loadSettings(), ...patch });
  }, []);

  return { settings, update, loaded };
}
