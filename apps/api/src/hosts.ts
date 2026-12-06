/**
 * Does `url` belong to `entry`?
 * - Entries with a port ("localhost:5001") must match host:port exactly.
 * - Otherwise the hostname must equal the entry or be a subdomain of it.
 */
export function hostMatches(url: URL, entry: string): boolean {
  const e = entry.trim().toLowerCase();
  if (!e) return false;
  if (e.includes(':')) return url.host.toLowerCase() === e;
  const h = url.hostname.toLowerCase();
  return h === e || h.endsWith(`.${e}`);
}

export function hostMatchesAny(url: URL, entries: readonly string[]): boolean {
  return entries.some((e) => hostMatches(url, e));
}

export function tryParseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** Fill "{name}" placeholders. Unknown placeholders are left as-is. */
export function fillTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => {
    const v = vars[key];
    return v === undefined ? m : String(v);
  });
}
