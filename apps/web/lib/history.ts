import { z } from 'zod';
import { Risk } from '@safe-qr/shared';

/** Hostnames only. Never store full URLs (they can carry tokens). */
const KEY = 'safeqr:history';
const MAX = 50;

const HistoryEntry = z.object({ host: z.string().max(253), risk: Risk, at: z.number() });
export type HistoryEntry = z.infer<typeof HistoryEntry>;

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = z.array(HistoryEntry).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export function addHistory(finalUrl: string, risk: Risk): void {
  let host: string;
  try {
    host = new URL(finalUrl).hostname;
  } catch {
    return;
  }
  try {
    const next = [{ host, risk, at: Date.now() }, ...loadHistory()].slice(0, MAX);
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
}

export function clearHistory(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
