import type { Sandbox } from '@vercel/sandbox';
import type { Hop, RuleResult, SourceResult, Verdict, WsEvent } from '@safe-qr/shared';
import { config } from './config';
import { env } from './env';
import { tryParseUrl } from './hosts';
import { extractFacts } from './llm/extract';
import { followRedirects, type RedirectResult } from './redirects';
import { runRules } from './rules/index';
import type { RuleContext } from './rules/types';
import { createSandbox, destroySandbox } from './sandbox/pool';
import { runBrowser } from './sandbox/run';
import { score, type LlmOutcome } from './scoring';
import type { Session } from './security/sessions';
import { checkSources } from './sources/index';

/** Extra hop URLs we also send to S (beyond the input URL), to avoid hammering third-party APIs. */
const MAX_EXTRA_SOURCE_URLS = 5;

function httpUrls(urls: string[]): URL[] {
  return [...new Map(urls.map((u) => [u, tryParseUrl(u)])).values()].filter(
    (u): u is URL => u !== null && (u.protocol === 'http:' || u.protocol === 'https:'),
  );
}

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
  const pushHop = (hop: Hop) => {
    hops.push(hop);
    emit({ type: 'hop', hop });
  };

  // Boot the microVM while R1 ∥ S run; the URL is only sent to it after R1 found no hard block.
  const sandboxP: Promise<Sandbox | null> | null = session.deepScan
    ? createSandbox(signal).catch((err: unknown) => {
        console.error('[sandbox] create failed:', (err as Error).message);
        return null;
      })
    : null;

  const work = async () => {
    // S on the input URL starts right away, in parallel with the redirect walk (R1 network part).
    const sInitial = checkSources(session.url, onSource);
    const redirect: RedirectResult = await followRedirects(session.url, pushHop, signal);
    finalUrl = redirect.finalUrl;
    if (redirect.stop?.reason === 'error') failed = true; // unreachable is "unknown", never "safe"

    const chain = httpUrls(hops.map((h) => h.url));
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

    if (!sandboxP) return;
    if (rules.some((r) => r.block)) return; // blocked links are never opened, not even in the sandbox

    try {
      const sandbox = await sandboxP;
      if (!sandbox) throw new Error('no sandbox');
      emit({ type: 'thought', text: 'Opening the page in a throwaway sandbox…' });
      const { facts, screenshot } = await runBrowser(sandbox, session.url, (data) => emit({ type: 'frame', data }), signal);

      // JS / meta-refresh redirects only a real browser sees.
      for (const nav of facts.navigations) {
        if (nav.kind === 'js' || nav.kind === 'meta') pushHop({ index: hops.length, url: nav.url, status: null, kind: nav.kind });
      }
      if (tryParseUrl(facts.finalUrl)) finalUrl = facts.finalUrl;

      emit({ type: 'thought', text: 'Checking the rendered page…' });
      const pageCtx: RuleContext = {
        ...ctx,
        chain: httpUrls([...chain.map((u) => u.href), ...facts.navigations.map((n) => n.url), facts.finalUrl]),
        finalUrl: tryParseUrl(finalUrl) ?? ctx.finalUrl,
        page: facts,
      };
      await runRules('R2', config.rules, pageCtx, onRule);

      emit({ type: 'thought', text: 'Asking the AI to describe the page. It can only report facts, not decide safety.' });
      llm = await extractFacts({
        finalUrl,
        title: facts.title,
        visibleText: facts.visibleText,
        ...(screenshot ? { screenshotJpegBase64: screenshot } : {}),
        alreadyCovered: rules.filter((r) => r.hit).map((r) => r.id),
      });
      if (llm.status === 'ok' && llm.data.summary_en) emit({ type: 'thought', text: llm.data.summary_en.slice(0, 500) });
    } catch (err) {
      console.error('[pipeline] deep scan failed:', (err as Error).message);
      deepFailed = true;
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

  // The box self-destructs on every path: done, failed, timed out or client gone.
  void sandboxP?.then((sb) => (sb ? destroySandbox(sb) : undefined));

  const verdict = score(
    { rules, sources, llm, finalUrl, hops, mode: session.deepScan ? 'deep' : 'quick', failed, deepFailed },
    config.scoring,
    config.brands,
  );
  return { verdict, complete: !failed && !deepFailed };
}
