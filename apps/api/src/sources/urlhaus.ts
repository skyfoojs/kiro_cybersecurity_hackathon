import type { SourceResult } from '@safe-qr/shared';

export const name = 'urlhaus';

/**
 * URLhaus (abuse.ch).
 * TODO: POST https://urlhaus-api.abuse.ch/v1/url/ (form field `url`). abuse.ch now requires an
 *       Auth-Key header; add URLHAUS_API_KEY to env.ts + .env.example. query_status "ok" -> 'malicious',
 *       "no_results" -> 'clean'.
 */
export async function checkUrl(_url: string): Promise<SourceResult> {
  return { name, status: 'unknown', detail: 'Not implemented yet' };
}
