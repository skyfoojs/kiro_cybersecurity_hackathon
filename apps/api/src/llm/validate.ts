import { ValidatorReview, type LlmExtract } from '@safe-qr/shared';
import { env } from '../env';
import type { ValidatorOutcome } from '../scoring';
import { buildValidatorUserText, VALIDATOR_SYSTEM_PROMPT } from './validatorPrompt';

export function isValidatorConfigured(): boolean {
  return env.VALIDATOR_API_KEY !== undefined;
}

export type ValidateInput = { title: string; visibleText: string; facts: LlmExtract };
export type ValidateDeps = { fetcher?: typeof fetch; signal?: AbortSignal };

/** The facts the validator may check. The logo and screenshot are not text, and summaries are not scored. */
function reviewable(f: LlmExtract) {
  return {
    brand_looks_like: f.brand_looks_like,
    asks_for: f.asks_for,
    urgency_or_threat: f.urgency_or_threat,
    pressure_tactics: f.pressure_tactics,
    moves_to_other_channel: f.moves_to_other_channel,
    text_addresses_ai_or_claims_safe: f.text_addresses_ai_or_claims_safe,
  };
}

/**
 * Second opinion from a NON-Claude model (any OpenAI-compatible endpoint), text only.
 * Its answer can only reduce the points Claude's own facts earned (see applyReview in scoring.ts).
 * No key = 'skipped'. Timeout, HTTP error or invalid output = 'failed', which is ignored (Claude's points stand).
 */
export async function reviewFacts(input: ValidateInput, deps: ValidateDeps = {}): Promise<ValidatorOutcome> {
  const key = env.VALIDATOR_API_KEY;
  if (!key) return { status: 'skipped' };
  try {
    const timeout = AbortSignal.timeout(env.VALIDATOR_TIMEOUT_MS);
    const res = await (deps.fetcher ?? fetch)(`${env.VALIDATOR_BASE_URL.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: env.VALIDATOR_MODEL,
        temperature: 0,
        max_tokens: env.VALIDATOR_MAX_TOKENS,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: VALIDATOR_SYSTEM_PROMPT },
          { role: 'user', content: buildValidatorUserText({ title: input.title, visibleText: input.visibleText, facts: reviewable(input.facts) }) },
        ],
      }),
      signal: deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout,
    });
    if (!res.ok) return { status: 'failed' };
    const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return { status: 'failed' };
    const parsed = ValidatorReview.safeParse(JSON.parse(content));
    return parsed.success ? { status: 'ok', data: parsed.data } : { status: 'failed' };
  } catch {
    // Never log the request: it holds the key and page text.
    return { status: 'failed' };
  }
}
