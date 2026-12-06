import type { IncomingMessage } from 'node:http';
import { ON_VERCEL } from '../paths';

/**
 * The caller's IP. Behind Vercel's edge every socket comes from the proxy, so use the
 * `x-real-ip` header Vercel sets (clients can't override it). Locally, the socket address.
 * Never trust forwarding headers when not on Vercel: anyone could send them.
 */
export function clientIp(req: IncomingMessage): string {
  if (ON_VERCEL) {
    const real = req.headers['x-real-ip'];
    if (typeof real === 'string' && real) return real;
  }
  return req.socket.remoteAddress ?? 'unknown';
}
