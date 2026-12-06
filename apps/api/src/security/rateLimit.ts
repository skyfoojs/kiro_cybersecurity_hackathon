/**
 * In-memory fixed-window limiter keyed by IP. Per server instance: on Vercel each instance counts
 * separately, so add a Vercel Firewall rate-limit rule on /stream for a global cap.
 */
export function createIpLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { start: number; count: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (now - h.start >= windowMs) hits.delete(ip);
  }, windowMs).unref();
  return (ip: string): boolean => {
    const now = Date.now();
    const h = hits.get(ip);
    if (!h || now - h.start >= windowMs) {
      hits.set(ip, { start: now, count: 1 });
      return true;
    }
    h.count += 1;
    return h.count <= limit;
  };
}

/** 5 scans per minute per IP. */
export const allowScan = createIpLimiter(5, 60_000);

/** Simple per-connection limiter for WS input (tap/scroll). */
export function createMessageLimiter(maxPerSecond: number) {
  let windowStart = Date.now();
  let count = 0;
  return (): boolean => {
    const now = Date.now();
    if (now - windowStart >= 1000) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    return count <= maxPerSecond;
  };
}
