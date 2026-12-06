import { DEFAULT_SETTINGS, Settings, SETTINGS_STORAGE_KEY } from '@safe-qr/shared';

const CHANGE_EVENT = 'safeqr:settings-changed';

/** localStorage is untrusted: validate, and fall back to defaults on any problem. */
export function loadSettings(): Settings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = Settings.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(next: Settings): void {
  const valid = Settings.safeParse(next);
  if (!valid.success) return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(valid.data));
  } catch {
    // Private mode / embedded browser: keep going with in-memory state.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Calls `cb` when settings change in this tab or another one. */
export function subscribeSettings(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === SETTINGS_STORAGE_KEY) cb();
  };
  window.addEventListener(CHANGE_EVENT, cb);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, cb);
    window.removeEventListener('storage', onStorage);
  };
}
