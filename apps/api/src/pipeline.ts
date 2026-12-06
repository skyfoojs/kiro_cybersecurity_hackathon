import type { Hop, RuleResult, SourceResult, Verdict, WsEvent } from '@safe-qr/shared';
import { config } from './config';
import { env } from './env';
import { tryParseUrl } from './hosts';
import { followRedirects, type RedirectResult } from './redirects';
import { GATE_RULE_IDS, runRules } from './rules/index';
import type { RuleContext } from './rules/types';
import { extractFacts } from './llm/extract';
import { reviewFacts } from './llm/validate';
import { parsePageFacts } from './sandbox/pageFacts';
import { runSandbox } from './sandbox/pool';
import { score, type LlmOutcome, type ValidatorOutcome } from './scoring';
import type { Session } from './security/sessions';
import { checkSources } from './sources/index';

/** New hosts in the chain that also go to third-party APIs (beyond the input URL), to avoid hammering them. */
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
  let review: ValidatorOutcome = { status: 'skipped' };

  const onRule = (r: RuleResult) => {
    rules.push(r);
    emit({ type: 'rule', result: r });
  };
  const onSource = (r: SourceResult) => {
    sources.push(r);
    emit({ type: 'source', result: r });
  };

  const work = async () => {
    // 1. Walk the redirect chain. Every hop is SSRF-checked before it is requested (security/ssrf.ts).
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
      certs: new Map(),
      brands: config.brands,
      page: null,
    };

    // 2. Gate: R-SCHEME / R-PRIV. A hit means BLOCKED and nothing else runs (no rules, no feeds, no sandbox).
    const isGate = (id: string) => GATE_RULE_IDS.includes(id);
    const gate = await runRules('R1', config.rules.filter((d) => isGate(d.id)), ctx, onRule);
    if (gate.some((r) => r.block)) return;

    // 3. R1 rules ∥ feed lookup (S) on the input URL and every hop.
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
        return checkSources(u.href, (r) => (external || r.status === 'malicious' || r.status === 'suspicious') && onSource(r), !external);
      });
    await Promise.all([
      runRules('R1', config.rules.filter((d) => !isGate(d.id)), ctx, onRule),
      checkSources(session.url, onSource),
      ...hopChecks,
    ]);

    // 4. Deep Scan gate. Off = R2 and the LLM never run, and the verdict is labelled "quick".
    if (session.deepScan) {
      emit({ type: 'thought', text: 'Opening the page in a throwaway sandbox…' });
      try {
        // sandbox → R2 on the first view → LLM facts.
        const run = await runSandbox(session.url, (data) => emit({ type: 'frame', data }), signal);
        const page = parsePageFacts(run.facts); // untrusted: invalid = deep scan failed (fail closed)
        if (!page) throw new Error('Sandbox returned invalid page facts');
        await runRules('R2', config.rules, { ...ctx, page }, onRule);
        // Claude reads the first view and returns facts only (never a risk level). Failure is scored as suspicious.
        emit({ type: 'thought', text: 'Reading what the page asks for…' });
        llm = await extractFacts(
          {
            finalUrl,
            title: page.title,
            visibleText: page.visibleText, // visible text only: hidden text is R-HIDDEN evidence
            screenshotJpegBase64: run.screenshotJpegBase64,
            alreadyCovered: rules.filter((r) => r.hit).map((r) => r.id),
          },
          { actions: run.actions, onStep: (text) => emit({ type: 'thought', text }), signal },
        );
        // A second, non-Claude model reads the same visible text and challenges Claude's facts.
        // It can only reduce the points those facts earned; failure or no key leaves them as they are.
        if (llm.status === 'ok') {
          review = await reviewFacts({ title: page.title, visibleText: page.visibleText, facts: llm.data }, { signal });
        }
        // TODO: re-run R2 once if the page changed after the agent's clicks.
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
    { rules, sources, llm, review, finalUrl, hops, mode: session.deepScan ? 'deep' : 'quick', failed, deepFailed },
    config.scoring,
    config.brands,
  );
  return { verdict, complete: !failed && !deepFailed };
}
