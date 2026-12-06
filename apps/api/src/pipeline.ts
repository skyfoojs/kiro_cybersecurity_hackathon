import type { Hop, RuleResult, SourceResult, Verdict, WsEvent } from '@safe-qr/shared';
import { config } from './config';
import { env } from './env';
import { tryParseUrl } from './hosts';
import { followRedirects, type RedirectResult } from './redirects';
import { runRules } from './rules/index';
import type { RuleContext } from './rules/types';
import { acquireSandbox } from './sandbox/pool';
import { score, type LlmOutcome } from './scoring';
import type { Session } from './security/sessions';
import { checkSources } from './sources/index';

/** Extra hop URLs we also send to S (beyond the input URL), to avoid hammering third-party APIs. */
const MAX_EXTRA_SOURCE_URLS = 5;

/**
 * R1 ∥ S always; sandbox → R2 → LLM only when session.deepScan.
 * Streams every intermediate result via `emit`. Always resolves with a verdict (fail closed).
 */
export async function runPipeline(session: Session, emit: (e: WsEvent) => void, outerSignal: AbortSignal): Promise<{ verdict: Verdict; complete: boolean }> {
  const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(env.SCAN_TIMEOUT_MS)]);
  const rules: RuleResult[] = [];
  const sources: SourceResult[] = [];
  const hops: Hop[] = [];
  let finalUrl = session.url;
  let failed = false;
  let deepFailed = false;
  let llm: LlmOutcome = { status: 'skipped' };

  const onRule = (r: RuleResult) => {
    rules.push(r);
    emit({ type: 'rule', result: r });
  };
  const onSource = (r: SourceResult) => {
    sources.push(r);
    emit({ type: 'source', result: r });
  };

  const work = async () => {
    // S on the input URL starts right away, in parallel with the redirect walk (R1 network part).
    const sInitial = checkSources(session.url, onSource);
    const redirect: RedirectResult = await followRedirects(
      session.url,
      (hop) => {
        hops.push(hop);
        emit({ type: 'hop', hop });
      },
      signal,
    );
    finalUrl = redirect.finalUrl;
    if (redirect.stop?.reason === 'error') failed = true; // unreachable is "unknown", never "safe"

    const chain = [...new Map(hops.map((h) => [h.url, tryParseUrl(h.url)])).values()].filter(
      (u): u is URL => u !== null && (u.protocol === 'http:' || u.protocol === 'https:'),
    );
    const ctx: RuleContext = {
      inputUrl: new URL(session.url),
      chain,
      hops,
      finalUrl: tryParseUrl(finalUrl) ?? new URL(session.url),
      redirectStop: redirect.stop,
      brands: config.brands,
      page: null,
    };

    // One extra S check per new host in the chain (the input URL's host is already being checked).
    const seenHosts = new Set([ctx.inputUrl.host]);
    const extra = chain
      .filter((u) => !seenHosts.has(u.host) && seenHosts.add(u.host))
      .slice(0, MAX_EXTRA_SOURCE_URLS);
    await Promise.all([
      runRules('R1', config.rules, ctx, onRule),
      sInitial,
      ...extra.map((u) => checkSources(u.href, onSource)),
    ]);

    if (session.deepScan) {
      emit({ type: 'thought', text: 'Opening the page in a throwaway sandbox…' });
      try {
        // TODO: sandbox → frames (emit 'frame') → PageFacts → R2 rules → extractFacts().
        await acquireSandbox();
      } catch (err) {
        console.error('[pipeline] deep scan failed:', (err as Error).message);
        deepFailed = true;
      }
    }
  };

  try {
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(new Error('aborted'));
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      work().then(resolve, reject);
    });
  } catch (err) {
    console.error('[pipeline] scan did not finish:', (err as Error).message);
    failed = true;
  }

  const verdict = score(
    { rules, sources, llm, finalUrl, hops, mode: session.deepScan ? 'deep' : 'quick', failed, deepFailed },
    config.scoring,
    config.brands,
  );
  return { verdict, complete: !failed && !deepFailed };
}
