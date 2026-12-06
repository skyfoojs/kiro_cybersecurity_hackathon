/**
 * The lookup key shared by ingestion and lookup. Pure.
 * Lowercase scheme/host, no fragment, no credentials, no default port, no trailing slash,
 * query kept as is. Returns null for anything that is not a parseable http(s) URL.
 * Never resolves DNS or follows redirects.
 */
export function normalizeUrl(input: string): string | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  // URL.host already drops default ports and lowercases.
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.protocol}//${u.host}${path}${u.search}`;
}

/** Lowercase host, plus the port when it is not the default (so localhost:5001 and localhost:5002 differ). */
export function hostOf(input: string): string | null {
  try {
    const u = new URL(input.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.host : null;
  } catch {
    return null;
  }
}
