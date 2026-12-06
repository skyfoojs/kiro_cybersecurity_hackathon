import type { Sandbox } from '@vercel/sandbox';
import type { Hop, RuleResult, SourceResult, Verdict, WsEvent } from '@safe-qr/shared';
import { config } from './config';
import { env } from './env';
import { tryParseUrl } from './hosts';
import { extractFacts } from './llm/extract';
import { reviewFacts } from './llm/validate';
import { followRedirects, type RedirectResult } from './redirects';
import { GATE_RULE_IDS, runRules } from './rules/index';
import type { RuleContext } from './rules/types';
import { createSandbox, destroySandbox } from './sandbox/pool';
import { startBrowser, type BrowserSession } from './sandbox/run';
import { score, type LlmOutcome, type ValidatorOutcome } from './scoring';
import type { SandboxCredentials } from './sandbox/pool';
import { checkSources } from './sources/index';

/** New hosts in the chain that also go to third-party APIs (beyond the input URL), to avoid hammering them. */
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
/** One scan. `url` passed the SSRF pre-check; `deepScan` is what the server decided. */
export type ScanJob = { url: string; deepScan: boolean; sandboxAuth: SandboxCredentials | null };

export async function runPipeline(session: ScanJob, emit: (e: WsEvent) => void, outerSignal: AbortSignal): Promise<{ verdict: Verdict; complete: boolean }> {
  const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(env.SCAN_TIMEOUT_MS)]);
  const rules: RuleResult[] = [];
  const sources: SourceResult[] = [];
  const hops: Hop[] = [];
  let finalUrl = session.url;
  let failed = false;
  let deepFailed = false;
  let llm: LlmOutcome = { status: 'skipped' };
  let review: ValidatorOutcome = { status: 'skipped' };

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

  // Boot the microVM while the quick checks run; the URL is only sent to it after the gate and R1
  // found no hard block. It is destroyed on every path below.
  const sandboxP: Promise<Sandbox | null> | null = session.deepScan
    ? createSandbox(signal, session.sandboxAuth).catch((err: unknown) => {
        console.error('[sandbox] create failed:', (err as Error).message);
        return null;
      })
    : null;

  const work = async () => {
    // 1. Walk the redirect chain. Every hop is SSRF-checked before it is requested (security/ssrf.ts).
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
      certs: new Map(),
      brands: config.brands,
      page: null,
    };

    // 2. Gate: R-SCHEME / R-PRIV. A hit means BLOCKED and nothing else runs (no rules, no feeds, no sandbox).
    const isGate = (id: string) => GATE_RULE_IDS.includes(id);
    const gate = await runRules('R1', config.rules.filter((d) => isGate(d.id)), ctx, onRule);
    if (gate.some((r) => r.block)) return;

    // 3. R1 rules ∥ feed lookup (S) on the input URL and every hop.
    // Only the destination (last hop) may be submitted to VirusTotal for a fresh analysis.
    const finalHref = chain[chain.length - 1]?.href ?? ctx.inputUrl.href;
    const seenHref = new Set([ctx.inputUrl.href]);
    const seenHost = new Set([ctx.inputUrl.host]);
    let externalChecks = 0;
    const hopChecks = chain
      .filter((u) => !seenHref.has(u.href))
      .map((u) => {
        seenHref.add(u.href);
        // Third-party APIs (rate-limited) only see the first few new hosts; in-memory sources see every hop.
        const newHost = !seenHost.has(u.host);
        seenHost.add(u.host);
        const external = newHost && externalChecks < MAX_EXTRA_SOURCE_URLS;
        if (external) externalChecks++;
        return checkSources(
          u.href,
          (r) => (external || r.status === 'malicious' || r.status === 'suspicious') && onSource(r),
          !external,
          { submit: u.href === finalHref },
        );
      });
    // Sources can be slow (a fresh VirusTotal analysis takes ~15-25 s), so they keep running in the
    // background while the deep scan runs. The verdict waits for both.
    const sourcesDone = Promise.all([checkSources(session.url, onSource, false, { submit: session.url === finalHref }), ...hopChecks]);
    await runRules('R1', config.rules.filter((d) => !isGate(d.id)), ctx, onRule);
    await Promise.all([deep(ctx, chain), sourcesDone]);
  };

  const deep = async (ctx: RuleContext, chain: URL[]) => {
    // 4. Deep Scan gate. Off = R2 and the LLM never run, and the verdict is labelled "quick".
    if (!sandboxP) return;
    if (rules.some((r) => r.block)) return; // blocked links are never opened, not even in the sandbox

    let browser: BrowserSession | null = null;
    try {
      const sandbox = await sandboxP;
      if (!sandbox) throw new Error('no sandbox');
      emit({ type: 'thought', text: 'Opening the page in a throwaway sandbox…' });
      // Facts and every stdout line are zod-validated inside startBrowser(); invalid = throw = fail closed.
      browser = await startBrowser(sandbox, session.url, (data) => emit({ type: 'frame', data }), signal);
      const { facts: page, screenshot } = browser;

      // JS / meta-refresh redirects only a real browser sees.
      for (const nav of page.navigations) {
        if (nav.kind === 'js' || nav.kind === 'meta') pushHop({ index: hops.length, url: nav.url, status: null, kind: nav.kind });
      }
      if (tryParseUrl(page.finalUrl)) finalUrl = page.finalUrl;

      emit({ type: 'thought', text: 'Checking the rendered page…' });
      const pageCtx: RuleContext = {
        ...ctx,
        chain: httpUrls([...chain.map((u) => u.href), ...page.navigations.map((n) => n.url), page.finalUrl]),
        finalUrl: tryParseUrl(finalUrl) ?? ctx.finalUrl,
        page,
      };
      await runRules('R2', config.rules, pageCtx, onRule);

      // The LLM reads the first view and returns facts only (never a risk level). Failure is scored as suspicious.
      emit({ type: 'thought', text: 'Reading what the page asks for…' });
      llm = await extractFacts(
        {
          finalUrl,
          title: page.title,
          visibleText: page.visibleText, // visible text only: hidden text is R-HIDDEN evidence
          ...(screenshot ? { screenshotJpegBase64: screenshot } : {}),
          alreadyCovered: rules.filter((r) => r.hit).map((r) => r.id),
        },
        // Agent loop: the model may scroll / screenshot / find_inputs (read-only) before reporting.
        // The live view keeps streaming, so the user watches it look around.
        { actions: browser.actions, onStep: (text) => emit({ type: 'thought', text }), signal },
      );
      void browser.finish(); // done looking: let the browser exit; the VM is destroyed below
      // A second, non-Claude model reads the same visible text and challenges the facts.
      // It can only reduce the points those facts earned; failure or no key leaves them as they are.
      if (llm.status === 'ok') {
        review = await reviewFacts({ title: page.title, visibleText: page.visibleText, facts: llm.data }, { signal });
      }
    } catch (err) {
      console.error('[pipeline] deep scan failed:', (err as Error).message);
      deepFailed = true;
    } finally {
      void browser?.finish();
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

  // The box self-destructs on every path: done, failed, blocked, timed out or client gone.
  void sandboxP?.then((sb) => (sb ? destroySandbox(sb) : undefined));

  const verdict = score(
    { rules, sources, llm, review, finalUrl, hops, mode: session.deepScan ? 'deep' : 'quick', failed, deepFailed },
    config.scoring,
    config.brands,
  );
  return { verdict, complete: !failed && !deepFailed };
}
