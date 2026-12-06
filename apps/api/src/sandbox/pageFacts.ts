import { PageFacts } from '@safe-qr/shared';

/**
 * The sandbox is untrusted: validate whatever it reports.
 * null = invalid, which the pipeline treats as a deep-scan failure (fail closed).
 */
export function parsePageFacts(raw: unknown): PageFacts | null {
  const parsed = PageFacts.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
