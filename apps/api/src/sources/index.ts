import { SourceResult } from '@safe-qr/shared';
import { env } from '../env';
import * as blocklist from './blocklist';
import * as virustotal from './virustotal';
import * as gsb from './gsb';
import * as urlhaus from './urlhaus';
import * as feedSource from './feedSource';

export type SourceOptions = {
  /** May submit the URL for a fresh analysis (VirusTotal). The pipeline sets it for the final URL only. */
  submit?: boolean;
};
type Source = {
  name: string;
  local?: boolean;
  /** Overrides SOURCE_TIMEOUT_MS (VirusTotal waits for a submitted analysis). */
  timeoutMs?: number;
  checkUrl: (url: string, opts?: SourceOptions) => Promise<SourceResult>;
};

const sources: readonly Source[] = [blocklist, feedSource, virustotal, gsb, urlhaus];

function withTimeout(source: Source, url: string, opts: SourceOptions): Promise<SourceResult> {
  return new Promise((resolve) => {
    const timer = setTimeout(
      () => resolve({ name: source.name, status: 'unknown', detail: 'Timed out' }),
      source.timeoutMs ?? env.SOURCE_TIMEOUT_MS,
    );
    source
      .checkUrl(url, opts)
      .then((r) => {
        // Sources talk to third parties: re-validate, and fail closed on garbage.
        const parsed = SourceResult.safeParse(r);
        resolve(parsed.success ? parsed.data : { name: source.name, status: 'unknown', detail: 'Invalid response' });
      })
      .catch(() => resolve({ name: source.name, status: 'unknown', detail: 'Error' }))
      .finally(() => clearTimeout(timer));
  });
}

/**
 * Check one URL against every source in parallel. Timeout or error = 'unknown', never 'clean'.
 * onResult fires as each source finishes.
 * `localOnly` skips third-party APIs (rate-limited): used for the extra hops of a redirect chain.
 */
export async function checkSources(
  url: string,
  onResult: (r: SourceResult) => void,
  localOnly = false,
  opts: SourceOptions = {},
): Promise<SourceResult[]> {
  const settled = await Promise.allSettled(
    sources.filter((s) => !localOnly || s.local).map(async (s) => {
      const r = await withTimeout(s, url, opts);
      onResult(r);
      return r;
    }),
  );
  return settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
}
