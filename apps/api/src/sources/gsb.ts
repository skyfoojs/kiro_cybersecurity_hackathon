import type { SourceResult } from '@safe-qr/shared';
import { env } from '../env';

export const name = 'google-safe-browsing';

/**
 * Google Safe Browsing Lookup API.
 * TODO: POST https://safebrowsing.googleapis.com/v4/threatMatches:find?key=...
 *       (threatTypes MALWARE, SOCIAL_ENGINEERING, UNWANTED_SOFTWARE); zod-parse the body;
 *       any match -> 'malicious', empty -> 'clean'.
 */
export async function checkUrl(_url: string): Promise<SourceResult> {
  if (!env.GSB_API_KEY) return { name, status: 'unknown', detail: 'Not configured' };
  return { name, status: 'unknown', detail: 'Not implemented yet' };
}
