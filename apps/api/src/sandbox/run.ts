import {
  BLOCKED_IPV4_RANGES,
  BLOCKED_IPV6_RANGES,
  SANDBOX_LIMITS,
  SANDBOX_MAX_ACTIONS,
  SandboxCommand,
  SandboxEvent,
  type PageFacts,
} from '@safe-qr/shared';
import type { Sandbox } from '@vercel/sandbox';
import type { SandboxActions } from '../llm/actions';
import { SANDBOX_COMMAND_TIMEOUT_MS } from './pool';
import { parsePageFacts } from './pageFacts';

/** How long one read-only action (scroll / screenshot / find_inputs) may take. */
const ACTION_TIMEOUT_MS = 10_000;

/** Longest stdout line we'll even look at: the biggest legal line (screenshot) plus JSON overhead. */
const MAX_LINE_CHARS = SANDBOX_LIMITS.screenshotChars + 1_000;
/** A facts line is the JSON wrapper + PageFacts; anything bigger is dropped. */
const MAX_FACTS_LINE_CHARS = SANDBOX_LIMITS.factsChars;
const MAX_STDERR_LOG_CHARS = 2_000;


export type LineStats = { accepted: number; ignored: number; oversized: number };

/**
 * Split a stream into lines without ever holding more than MAX_LINE_CHARS:
 * an over-long line is discarded up to its newline instead of buffered.
 */
export function createLineSplitter(onLine: (line: string) => void, onOversized: () => void) {
  let buffer = '';
  let discarding = false;
  return {
    push(chunk: string) {
      let start = 0;
      for (let nl = chunk.indexOf('\n'); nl !== -1; nl = chunk.indexOf('\n', start)) {
        const piece = chunk.slice(start, nl);
        start = nl + 1;
        if (discarding) {
          discarding = false;
          buffer = '';
          continue;
        }
        if (buffer.length + piece.length > MAX_LINE_CHARS) {
          buffer = '';
          onOversized();
          continue;
        }
        onLine(buffer + piece);
        buffer = '';
      }
      if (discarding) return;
      const rest = chunk.slice(start);
      if (buffer.length + rest.length > MAX_LINE_CHARS) {
        buffer = '';
        discarding = true;
        onOversized();
      } else {
        buffer += rest;
      }
    },
    end() {
      if (!discarding && buffer) onLine(buffer);
      buffer = '';
    },
  };
}

/**
 * Parse one stdout line from the (untrusted) sandbox. Returns null for anything that isn't a
 * valid, in-limits SandboxEvent: non-JSON, unknown shapes and oversized facts are ignored.
 */
export function parseSandboxLine(line: string): SandboxEvent | 'oversized' | null {
  if (!line.trim()) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const parsed = SandboxEvent.safeParse(raw); // frame/screenshot size caps live in the schema
  if (!parsed.success) return null;
  if (parsed.data.type === 'facts' && line.length > MAX_FACTS_LINE_CHARS) return 'oversized';
  return parsed.data;
}

type ActionResult = Extract<SandboxEvent, { type: 'action_result' }>;

export type BrowserSession = {
  /** Page facts from the scripted run (zod-validated). */
  facts: PageFacts;
  /** Screenshot from the scripted run, for the LLM. */
  screenshot: string | null;
  /** Read-only actions for the LLM agent loop. Each answer is validated again by llm/extract.ts. */
  actions: SandboxActions;
  /** End the session (sends `done`) and wait for the browser to exit. Never throws. */
  finish(): Promise<LineStats>;
};

/**
 * Start browser-server.ts inside an already-created sandbox. Resolves once the scripted run has
 * sent valid page facts; the browser then stays up to answer read-only actions until finish().
 * The URL goes in over stdin as a JSON line (never as a shell string or argument).
 * Rejects on any failure before facts arrive; the pipeline treats that as a deep-scan failure (fail closed).
 */
export async function startBrowser(
  sandbox: Sandbox,
  url: string,
  onFrame: (jpegBase64: string, capturedAt: number | undefined) => void,
  signal: AbortSignal,
): Promise<BrowserSession> {
  const cmd = await sandbox.runCommand({
    cmd: 'node',
    args: ['browser-server.ts'],
    cwd: '/app',
    env: { HOME: '/tmp', NODE_ENV: 'production' },
    detached: true,
    stdin: true,
    timeoutMs: SANDBOX_COMMAND_TIMEOUT_MS,
    signal,
  });

  let stdinOpen = true;
  const send = async (c: SandboxCommand) => {
    if (!stdinOpen) throw new Error('sandbox session finished');
    await cmd.writeStdin(`${JSON.stringify(SandboxCommand.parse(c))}\n`);
  };
  await send({ type: 'start', url, blockedRanges: { v4: [...BLOCKED_IPV4_RANGES], v6: [...BLOCKED_IPV6_RANGES] } });

  const stats: LineStats = { accepted: 0, ignored: 0, oversized: 0 };
  let screenshot: string | null = null;
  let sandboxError: string | null = null;
  let resolveFacts!: (f: PageFacts) => void;
  let rejectFacts!: (e: Error) => void;
  const factsP = new Promise<PageFacts>((res, rej) => {
    resolveFacts = res;
    rejectFacts = rej;
  });
  let gotFacts = false;
  const pending = new Map<number, { resolve: (r: ActionResult) => void; reject: (e: Error) => void }>();

  const stdout = createLineSplitter(
    (line) => {
      const e = parseSandboxLine(line);
      if (e === 'oversized') return void stats.oversized++;
      if (!e) return void stats.ignored++;
      stats.accepted++;
      if (e.type === 'frame') onFrame(e.data, e.ts);
      else if (e.type === 'screenshot') screenshot = e.data;
      else if (e.type === 'facts' && !gotFacts) {
        const facts = parsePageFacts(e.facts);
        if (facts) {
          gotFacts = true;
          resolveFacts(facts);
        } else rejectFacts(new Error('sandbox returned invalid page facts'));
      } else if (e.type === 'action_result') {
        const p = pending.get(e.id);
        if (p) {
          pending.delete(e.id);
          p.resolve(e);
        }
      } else if (e.type === 'error') sandboxError = e.message;
    },
    () => stats.oversized++,
  );
  // stderr is for humans: log it (bounded), never parse it.
  const stderr = createLineSplitter(
    (line) => {
      if (line.trim()) console.error(`[sandbox] ${line.slice(0, MAX_STDERR_LOG_CHARS)}`);
    },
    () => console.error('[sandbox] (oversized stderr line dropped)'),
  );

  // Pump the log stream in the background for the whole session.
  const pump = (async () => {
    try {
      for await (const log of cmd.logs({ signal })) {
        if (log.stream === 'stdout') stdout.push(log.data);
        else stderr.push(log.data);
      }
    } finally {
      stdout.end();
      stderr.end();
      stdinOpen = false;
      const why = new Error(sandboxError ? `sandbox reported: ${sandboxError}` : 'sandbox browser exited');
      if (!gotFacts) rejectFacts(why);
      for (const p of pending.values()) p.reject(why);
      pending.clear();
    }
  })();
  pump.catch(() => undefined); // errors surface through factsP / pending actions / finish()

  let nextId = 1;
  const act = async (c: { action: 'scroll'; direction: 'up' | 'down' } | { action: 'screenshot' } | { action: 'find_inputs' }): Promise<ActionResult> => {
    if (nextId > SANDBOX_MAX_ACTIONS) throw new Error('action limit reached');
    const id = nextId++;
    const result = new Promise<ActionResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('action timed out'));
      }, ACTION_TIMEOUT_MS);
      pending.set(id, {
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
    });
    await send({ type: 'action', id, ...c } as SandboxCommand);
    const r = await result;
    if (!r.ok) throw new Error(`${c.action} not available`);
    return r;
  };

  const actions: SandboxActions = {
    async scroll(direction) {
      await act({ action: 'scroll', direction });
    },
    async screenshot() {
      const r = await act({ action: 'screenshot' });
      if (!r.screenshot) throw new Error('no screenshot');
      return r.screenshot;
    },
    async findInputs() {
      return (await act({ action: 'find_inputs' })).inputs ?? [];
    },
  };

  let finished: Promise<LineStats> | null = null;
  const finish = () =>
    (finished ??= (async () => {
      try {
        if (stdinOpen) {
          await send({ type: 'done' });
          stdinOpen = false;
          await cmd.closeStdin();
        }
      } catch {
        // already closed
      }
      try {
        await pump;
        const done = await cmd.wait({ signal });
        if (done.exitCode !== 0) console.error(`[sandbox] browser exited with ${done.exitCode}${sandboxError ? `: ${sandboxError}` : ''}`);
      } catch (err) {
        console.error('[sandbox] finish:', (err as Error).message);
      }
      if (stats.ignored || stats.oversized) console.error(`[sandbox] dropped lines: ${stats.ignored} invalid, ${stats.oversized} oversized`);
      return stats;
    })());

  try {
    const facts = await factsP;
    return { facts, screenshot, actions, finish };
  } catch (err) {
    await finish();
    throw err;
  }
}
