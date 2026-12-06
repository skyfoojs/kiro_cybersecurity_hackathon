import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { LlmExtract } from '@safe-qr/shared';
import { env } from '../env';
import type { LlmOutcome } from '../scoring';
import { InputsResult, ScreenshotResult, ScrollInput, type SandboxActions } from './actions';
import { AGENT_PROMPT_ADDENDUM, buildUserText, SYSTEM_PROMPT, TOOL_NAME } from './prompt';

const defaultClient = env.ANTHROPIC_API_KEY
  ? new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY,
      // Optional Anthropic-compatible gateway (e.g. Grafilab). The SDK appends /v1/messages.
      ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}),
      maxRetries: 0,
    })
  : null;

export function isLlmConfigured(): boolean {
  return defaultClient !== null;
}

/** The slice of the SDK we use. Lets tests pass a scripted fake. */
export type MessagesClient = {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming, options?: { timeout?: number; signal?: AbortSignal }): Promise<Anthropic.Message> };
};

const inputSchema = z.toJSONSchema(LlmExtract) as { type: 'object'; [k: string]: unknown };

const REPORT_TOOL: Anthropic.Tool = {
  name: TOOL_NAME,
  description: 'Record observable facts about the page. Facts only, no safety judgement.',
  input_schema: inputSchema,
};

// Read-only looking-around tools. There is deliberately no goto, no click, no type.
const AGENT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'scroll',
    description: 'Scroll the page view up or down by one screen. Read-only.',
    input_schema: { type: 'object', properties: { direction: { type: 'string', enum: ['up', 'down'] } }, required: ['direction'] },
  },
  { name: 'screenshot', description: 'Take a fresh screenshot of the current view. Read-only.', input_schema: { type: 'object', properties: {} } },
  { name: 'find_inputs', description: 'List the visible form inputs (type, name, autocomplete). Read-only.', input_schema: { type: 'object', properties: {} } },
  REPORT_TOOL,
];

export type ExtractInput = {
  finalUrl: string;
  title: string;
  /** VISIBLE text only. Hidden text is R-HIDDEN evidence and never goes to the LLM. */
  visibleText: string;
  screenshotJpegBase64?: string;
  alreadyCovered: string[];
};

export type ExtractOptions = {
  /** Sandbox actions. Present = the optional agent loop runs; absent = one forced call. */
  actions?: SandboxActions;
  /** Short progress text for the live view ("Scrolling down…"). */
  onStep?: (text: string) => void;
  signal?: AbortSignal;
  client?: MessagesClient | null;
  maxSteps?: number;
};

const wrapUntrusted = (s: string) => `<untrusted_page>\n${s.replace(/<\/?untrusted_page>/gi, '[tag removed]')}\n</untrusted_page>`;

function userContent(input: ExtractInput): Anthropic.ContentBlockParam[] {
  return [
    ...(input.screenshotJpegBase64
      ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: input.screenshotJpegBase64 } }]
      : []),
    { type: 'text' as const, text: buildUserText(input) },
  ];
}

function readReport(msg: Anthropic.Message): LlmOutcome | null {
  const block = msg.content.find((b) => b.type === 'tool_use' && b.name === TOOL_NAME);
  if (!block || block.type !== 'tool_use') return null;
  const parsed = LlmExtract.safeParse(block.input);
  return parsed.success ? { status: 'ok', data: parsed.data } : { status: 'failed' };
}

/** Run one read-only tool call. The sandbox's answer is untrusted: validate it, wrap it, bound it. */
async function runTool(name: string, rawInput: unknown, actions: SandboxActions, onStep?: (t: string) => void): Promise<Anthropic.ToolResultBlockParam['content']> {
  if (name === 'scroll') {
    const input = ScrollInput.parse(rawInput);
    onStep?.(input.direction === 'down' ? 'Scrolling down to see more…' : 'Scrolling back up…');
    await actions.scroll(input.direction);
    return 'Scrolled.';
  }
  if (name === 'screenshot') {
    onStep?.('Taking a closer look…');
    const data = ScreenshotResult.parse(await actions.screenshot());
    return [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }];
  }
  if (name === 'find_inputs') {
    onStep?.('Checking what the page asks you to type…');
    return wrapUntrusted(JSON.stringify(InputsResult.parse(await actions.findInputs())));
  }
  throw new Error(`Unknown tool ${name}`); // fail closed: nothing else is ever executed
}

/**
 * Claude reads the page and returns LlmExtract facts through one forced tool call. No risk level, ever.
 * With `actions` it may first look around (scroll / screenshot / find_inputs), at most `maxSteps` times.
 * No key -> 'skipped'. Timeout / error / invalid output -> 'failed' (scored as suspicious).
 */
export async function extractFacts(input: ExtractInput, opts: ExtractOptions = {}): Promise<LlmOutcome> {
  const client = opts.client === undefined ? defaultClient : opts.client;
  if (!client) return { status: 'skipped' };
  const maxSteps = opts.maxSteps ?? env.LLM_AGENT_MAX_STEPS;
  const agent = opts.actions !== undefined && maxSteps > 0;
  const call = (messages: Anthropic.MessageParam[], toolChoice: Anthropic.ToolChoice, tools: Anthropic.Tool[]) =>
    client.messages.create(
      { model: env.ANTHROPIC_MODEL, max_tokens: 800, system: agent ? SYSTEM_PROMPT + AGENT_PROMPT_ADDENDUM : SYSTEM_PROMPT, tools, tool_choice: toolChoice, messages },
      { timeout: env.LLM_TIMEOUT_MS, signal: opts.signal },
    );

  try {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: userContent(input) }];

    if (agent) {
      for (let step = 0; step < maxSteps; step++) {
        // 'any' = it must call a tool each turn: look again, or report.
        const msg = await call(messages, { type: 'any', disable_parallel_tool_use: true }, AGENT_TOOLS);
        const report = readReport(msg);
        if (report) return report;
        const use = msg.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
        if (!use) return { status: 'failed' };
        let content: Anthropic.ToolResultBlockParam['content'];
        let isError = false;
        try {
          content = await runTool(use.name, use.input, opts.actions!, opts.onStep);
        } catch {
          content = 'That action is not available.';
          isError = true;
        }
        messages.push({ role: 'assistant', content: msg.content });
        messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: use.id, content, is_error: isError }] });
      }
      // Out of steps: no more looking, report now.
      const last = messages[messages.length - 1];
      const nudge = { type: 'text' as const, text: `You have looked enough. Call ${TOOL_NAME} now.` };
      if (last && last.role === 'user' && Array.isArray(last.content)) last.content.push(nudge);
      else messages.push({ role: 'user', content: [nudge] });
    }

    const msg = await call(messages, { type: 'tool', name: TOOL_NAME, disable_parallel_tool_use: true }, [REPORT_TOOL]);
    return readReport(msg) ?? { status: 'failed' };
  } catch (err) {
    console.error('[llm] extract failed:', (err as Error).message);
    return { status: 'failed' };
  }
}
