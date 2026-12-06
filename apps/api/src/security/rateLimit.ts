import { rateLimit } from 'express-rate-limit';

/** 5 scans per minute per IP. */
export const scanRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many scans. Try again in a minute.' },
});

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
