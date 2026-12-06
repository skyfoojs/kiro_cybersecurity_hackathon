import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { LlmExtract } from '@safe-qr/shared';
import { env } from '../env';
import type { LlmOutcome } from '../scoring';
import { buildUserText, SYSTEM_PROMPT, TOOL_NAME } from './prompt';

const LLM_TIMEOUT_MS = 20_000;

const client = env.ANTHROPIC_API_KEY
  ? new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY,
      ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}),
      maxRetries: 0,
    })
  : null;

export function isLlmConfigured(): boolean {
  return client !== null;
}

const inputSchema = z.toJSONSchema(LlmExtract) as { type: 'object'; [k: string]: unknown };

export type ExtractInput = {
  finalUrl: string;
  title: string;
  /** VISIBLE text only. Hidden text is R-HIDDEN evidence and never goes to the LLM. */
  visibleText: string;
  screenshotJpegBase64?: string;
  alreadyCovered: string[];
};

/**
 * One forced tool call that returns LlmExtract facts. No risk level, ever.
 * Missing key -> 'skipped'. Timeout / error / invalid output -> 'failed' (scored as suspicious).
 */
export async function extractFacts(input: ExtractInput): Promise<LlmOutcome> {
  if (!client) return { status: 'skipped' };
  try {
    const msg = await client.messages.create(
      {
        model: env.ANTHROPIC_MODEL,
        max_tokens: 800,
        system: SYSTEM_PROMPT,
        tools: [
          {
            name: TOOL_NAME,
            description: 'Record observable facts about the page. Facts only, no safety judgement.',
            input_schema: inputSchema,
          },
        ],
        tool_choice: { type: 'tool', name: TOOL_NAME, disable_parallel_tool_use: true },
        messages: [
          {
            role: 'user',
            content: [
              ...(input.screenshotJpegBase64
                ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: input.screenshotJpegBase64 } }]
                : []),
              { type: 'text' as const, text: buildUserText(input) },
            ],
          },
        ],
      },
      { timeout: LLM_TIMEOUT_MS },
    );
    const block = msg.content.find((b) => b.type === 'tool_use' && b.name === TOOL_NAME);
    if (!block || block.type !== 'tool_use') return { status: 'failed' };
    const parsed = LlmExtract.safeParse(block.input);
    return parsed.success ? { status: 'ok', data: parsed.data } : { status: 'failed' };
  } catch (err) {
    console.error('[llm] extract failed:', (err as Error).message);
    return { status: 'failed' };
  }
}
