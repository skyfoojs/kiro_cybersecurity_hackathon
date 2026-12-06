import type { SourceResult } from '@safe-qr/shared';
import { env } from '../env';

export const name = 'virustotal';

/**
 * VirusTotal URL reputation.
 * TODO: GET https://www.virustotal.com/api/v3/urls/{base64url(url) without padding}
 *       header x-apikey; zod-parse data.attributes.last_analysis_stats;
 *       malicious >= scoring.overrides.virustotalMinEnginesMalicious -> 'malicious',
 *       1..min-1 -> 'suspicious', 0 with a recent analysis -> 'clean'. Cache results (free tier is tight).
 */
export async function checkUrl(_url: string): Promise<SourceResult> {
  if (!env.VIRUSTOTAL_API_KEY) return { name, status: 'unknown', detail: 'Not configured' };
  return { name, status: 'unknown', detail: 'Not implemented yet' };
}
