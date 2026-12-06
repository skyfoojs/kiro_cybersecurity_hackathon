/** Collapse whitespace and cut to `max` characters. For detail text built from page content (rendered as plain text only). */
export function snippet(s: string, max = 80): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
