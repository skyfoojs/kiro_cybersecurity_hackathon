import {
  BLOCKED_IPV4_RANGES,
  BLOCKED_IPV6_RANGES,
  SANDBOX_LIMITS,
  SandboxEvent,
  type PageFacts,
  type SandboxCommand,
} from '@safe-qr/shared';
import type { Sandbox } from '@vercel/sandbox';
import { SANDBOX_COMMAND_TIMEOUT_MS } from './pool';
import { parsePageFacts } from './pageFacts';

/** Longest stdout line we'll even look at: the biggest legal line (screenshot) plus JSON overhead. */
const MAX_LINE_CHARS = SANDBOX_LIMITS.screenshotChars + 1_000;
/** A facts line is the JSON wrapper + PageFacts; anything bigger is dropped. */
const MAX_FACTS_LINE_CHARS = SANDBOX_LIMITS.factsChars;
const MAX_STDERR_LOG_CHARS = 2_000;

export type SandboxRunResult = {
  facts: PageFacts;
  /** Last screenshot, for the LLM. */
  screenshot: string | null;
};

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

/**
 * Run browser-server.ts inside an already-created sandbox and stream its output.
 * The URL goes in over stdin as a JSON line (never as a shell string or argument).
 * Throws on any failure; the pipeline treats that as a deep-scan failure (fail closed).
 */
export async function runBrowser(
  sandbox: Sandbox,
  url: string,
  onFrame: (jpegBase64: string, capturedAt: number | undefined) => void,
  signal: AbortSignal,
): Promise<SandboxRunResult & { stats: LineStats }> {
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

  const start: SandboxCommand = {
    type: 'start',
    url,
    blockedRanges: { v4: [...BLOCKED_IPV4_RANGES], v6: [...BLOCKED_IPV6_RANGES] },
  };
  await cmd.writeStdin(`${JSON.stringify(start)}\n`);
  await cmd.closeStdin();

  let facts: PageFacts | null = null;
  let screenshot: string | null = null;
  let sandboxError: string | null = null;
  const stats: LineStats = { accepted: 0, ignored: 0, oversized: 0 };

  const stdout = createLineSplitter(
    (line) => {
      const e = parseSandboxLine(line);
      if (e === 'oversized') return void stats.oversized++;
      if (!e) return void stats.ignored++;
      stats.accepted++;
      if (e.type === 'frame') onFrame(e.data, e.ts);
      else if (e.type === 'screenshot') screenshot = e.data;
      else if (e.type === 'facts') facts = parsePageFacts(e.facts);
      else if (e.type === 'error') sandboxError = e.message;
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

  for await (const log of cmd.logs({ signal })) {
    if (log.stream === 'stdout') stdout.push(log.data);
    else stderr.push(log.data);
  }
  stdout.end();
  stderr.end();

  const done = await cmd.wait({ signal });
  if (stats.ignored || stats.oversized) console.error(`[sandbox] dropped lines: ${stats.ignored} invalid, ${stats.oversized} oversized`);
  if (sandboxError) throw new Error(`sandbox reported: ${sandboxError}`);
  if (done.exitCode !== 0) throw new Error(`browser exited with ${done.exitCode}`);
  if (!facts) throw new Error('sandbox returned no valid page facts');
  return { facts, screenshot, stats };
}
