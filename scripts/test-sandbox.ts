/**
 * npm run sandbox:test
 * Local checks for the sandbox image (build it first: npm run sandbox:build).
 * Runs the image exactly like Vercel Sandbox does (stdin/stdout, no ports) against
 * demo/sus-demo-site, and parses every stdout line with the API's own validator.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCKED_IPV4_RANGES, BLOCKED_IPV6_RANGES, type PageFacts, type SandboxCommand } from '@safe-qr/shared';
import { createLineSplitter, parseSandboxLine } from '../apps/api/src/sandbox/run';

const IMAGE = process.env.SANDBOX_TEST_IMAGE ?? 'safeqr-sandbox:local';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_DIR = path.join(ROOT, 'demo/sus-demo-site');
// From inside the container, the host's demo site is at host.docker.internal.
const DEMO_URL = 'http://host.docker.internal:5002/s/kenari-parking';
const RESULT_TIMEOUT_MS = 30_000;

const failures: string[] = [];
function check(ok: boolean, what: string, detail = ''): void {
  console.log(`${ok ? '  ✔' : '  ✖'} ${what}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures.push(what);
}

function pct(sorted: number[], p: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]! : NaN;
}

type RunResult = {
  exitCode: number | null;
  frames: { ts: number | undefined; receivedAt: number; bytes: number }[];
  facts: PageFacts | null;
  factsAt: number | null;
  screenshot: boolean;
  error: string | null;
  invalidLines: number;
  oversizedLines: number;
  stderr: string;
  startedAt: number;
  actionResults: { id: number; ok: boolean; screenshot?: string; inputs?: { type: string; name: string }[]; ms: number }[];
};

type AgentScript = { commands: object[]; then?: 'done' | 'close' };

function runImage(stdinLine: string, timeoutMs = 90_000, agent?: AgentScript): Promise<RunResult> {
  return new Promise((resolve) => {
    const r: RunResult = {
      exitCode: null,
      frames: [],
      facts: null,
      factsAt: null,
      screenshot: false,
      error: null,
      invalidLines: 0,
      oversizedLines: 0,
      stderr: '',
      startedAt: Date.now(),
      actionResults: [],
    };
    const child = spawn(
      'docker',
      ['run', '-i', '--rm', '--platform', 'linux/amd64', '--add-host=host.docker.internal:host-gateway', IMAGE, 'node', 'browser-server.ts'],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const killer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    // Agent loop: after facts, send one command, wait for its result, send the next; then done/close.
    const queue = [...(agent?.commands ?? [])];
    let sentAt = 0;
    const sendNext = () => {
      if (!agent) return;
      const next = queue.shift();
      sentAt = Date.now();
      if (next) child.stdin.write(`${JSON.stringify(next)}\n`);
      else if (agent.then === 'done') child.stdin.end('{"type":"done"}\n');
      else child.stdin.end();
    };
    const lines = createLineSplitter(
      (line) => {
        const e = parseSandboxLine(line);
        if (e === 'oversized') return void r.oversizedLines++;
        if (!e) return void r.invalidLines++;
        if (e.type === 'frame') r.frames.push({ ts: e.ts, receivedAt: Date.now(), bytes: Math.round((e.data.length * 3) / 4) });
        else if (e.type === 'facts') {
          r.facts = e.facts;
          r.factsAt = Date.now();
          sendNext();
        } else if (e.type === 'action_result') {
          r.actionResults.push({ id: e.id, ok: e.ok, screenshot: e.screenshot, inputs: e.inputs, ms: Date.now() - sentAt });
          sendNext();
        } else if (e.type === 'screenshot') r.screenshot = true;
        else if (e.type === 'error') r.error = e.message;
      },
      () => r.oversizedLines++,
    );
    child.stdout.setEncoding('utf8').on('data', (d: string) => lines.push(d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (r.stderr += d));
    child.on('close', (code) => {
      clearTimeout(killer);
      lines.end();
      r.exitCode = code;
      resolve(r);
    });
    if (agent) child.stdin.write(`${stdinLine}\n`);
    else child.stdin.end(`${stdinLine}\n`);
  });
}

function startLine(url: string, guard: boolean): string {
  const cmd: SandboxCommand = {
    type: 'start',
    url,
    // guard=false is a TEST-ONLY override so the container can reach the demo site on the
    // host's private Docker address (same idea as DEMO_ALLOW_HOSTS). Production always sends the full list.
    blockedRanges: guard ? { v4: [...BLOCKED_IPV4_RANGES], v6: [...BLOCKED_IPV6_RANGES] } : { v4: [], v6: [] },
  };
  return JSON.stringify(cmd);
}

async function startDemo(): Promise<ChildProcess> {
  if (!existsSync(path.join(DEMO_DIR, 'node_modules'))) {
    console.log('Installing demo site dependencies…');
    const r = spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: DEMO_DIR, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('demo npm install failed');
  }
  const demo = spawn('node', ['server.mjs'], { cwd: DEMO_DIR, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch('http://localhost:5002/s/kenari-parking', { redirect: 'manual' });
      if (res.status === 302) return demo;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  demo.kill();
  throw new Error('demo site did not start on :5002 (is something else using the port?)');
}

async function main(): Promise<void> {
  if (spawnSync('docker', ['image', 'inspect', IMAGE], { stdio: 'ignore' }).status !== 0) {
    console.error(`Image ${IMAGE} not found. Run: npm run sandbox:build`);
    process.exit(1);
  }

  console.log(`\n[1] Image hygiene (${IMAGE})`);
  const user = execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', IMAGE, 'whoami'], { encoding: 'utf8' }).trim();
  check(user !== 'root', 'runs as non-root', user);
  const env = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .Config.Env}}', IMAGE], { encoding: 'utf8' })) as string[];
  const history = execFileSync('docker', ['history', '--no-trunc', '--format', '{{.CreatedBy}}', IMAGE], { encoding: 'utf8' });
  const secretish = /(api[_-]?key|secret|token|password|passwd|anthropic|vercel_|aws_|gsb_)/i;
  check(!env.some((e) => secretish.test(e.split('=')[0]!)), 'no secret-looking env vars', env.map((e) => e.split('=')[0]).join(', '));
  check(!secretish.test(history), 'no secret-looking values in image history');
  const exposed = execFileSync('docker', ['inspect', '--format', '{{json .Config.ExposedPorts}}', IMAGE], { encoding: 'utf8' }).trim();
  check(exposed === 'null' || exposed === '{}', 'exposes no ports', exposed);

  console.log('\n[2] Bad input is rejected');
  const bad = await runImage('{"type":"start","url":"javascript:alert(1)"}', 30_000);
  check(bad.exitCode !== 0 && bad.error === 'invalid start command', 'invalid start command → error + non-zero exit', `exit ${bad.exitCode}, "${bad.error}"`);
  const junk = await runImage('not json at all', 30_000);
  check(junk.exitCode !== 0 && junk.error !== null, 'non-JSON stdin → error + non-zero exit', `exit ${junk.exitCode}`);

  const demo = await startDemo();
  try {
    console.log('\n[3] SSRF guard: demo on a private address is blocked');
    const blocked = await runImage(startLine(DEMO_URL, true));
    check(blocked.exitCode !== 0 && /BLOCKED_BY_CLIENT/.test(blocked.error ?? ''), 'private address blocked by the route guard', blocked.error ?? 'no error');
    check(blocked.facts === null, 'no page facts from a blocked load');

    console.log(`\n[4] Demo scan (${DEMO_URL}, guard off for this test only)`);
    const run = await runImage(startLine(DEMO_URL, false));
    const firstFrameMs = run.frames[0] ? run.frames[0].receivedAt - run.startedAt : NaN;
    const factsMs = run.factsAt ? run.factsAt - run.startedAt : NaN;
    check(run.exitCode === 0, 'browser exits 0', `exit ${run.exitCode}${run.error ? `, ${run.error}` : ''}`);
    check(run.frames.length >= 1 && firstFrameMs <= RESULT_TIMEOUT_MS, `≥1 frame within ${RESULT_TIMEOUT_MS / 1000}s`, `${run.frames.length} frames, first after ${firstFrameMs} ms`);
    check(run.facts !== null && factsMs <= RESULT_TIMEOUT_MS, `facts within ${RESULT_TIMEOUT_MS / 1000}s`, `after ${factsMs} ms`);
    check(run.invalidLines === 0 && run.oversizedLines === 0, 'every stdout line is a valid, in-limits SandboxEvent', `${run.invalidLines} invalid, ${run.oversizedLines} oversized`);
    check(run.screenshot, 'screenshot for the LLM received');

    const f = run.facts;
    if (f) {
      check(f.finalUrl.endsWith('/secure/verify-account'), 'followed meta + JS redirects to the final page', f.finalUrl);
      const kinds = f.navigations.map((n) => n.kind);
      check(kinds.includes('meta') && kinds.includes('js'), 'navigation log has meta and js hops', kinds.join(' → '));
      check(f.inputs.some((i) => i.type === 'password'), 'password input found', f.inputs.map((i) => `${i.type}:${i.name}`).join(', '));
      check(f.forms.some((fm) => fm.action.includes('/api/collect')), 'form posting to /api/collect found', f.forms.map((fm) => fm.action).join(', '));
      check(f.hiddenText.length >= 1, 'hidden text found', `${f.hiddenText.length} blocks`);
    }

    console.log('\n[4b] Agent loop: read-only actions after facts');
    const loop = await runImage(startLine(DEMO_URL, false), 90_000, {
      commands: [
        { type: 'action', id: 1, action: 'find_inputs' },
        { type: 'action', id: 2, action: 'scroll', direction: 'down' },
        { type: 'action', id: 3, action: 'screenshot' },
        { type: 'action', id: 4, action: 'scroll', direction: 'up' },
      ],
      then: 'done',
    });
    const byId = new Map(loop.actionResults.map((a) => [a.id, a]));
    const inputs = byId.get(1)?.inputs ?? [];
    check(loop.exitCode === 0, 'session ends cleanly on "done"', `exit ${loop.exitCode}${loop.error ? `, ${loop.error}` : ''}`);
    check(loop.actionResults.length === 4 && loop.actionResults.every((a) => a.ok), 'all 4 actions answered ok, matched by id', loop.actionResults.map((a) => `#${a.id}:${a.ok ? 'ok' : 'FAIL'} ${a.ms}ms`).join(', '));
    check(inputs.some((i) => i.type === 'password'), 'find_inputs sees the password field in view', inputs.map((i) => `${i.type}:${i.name}`).join(', '));
    check((byId.get(3)?.screenshot?.length ?? 0) > 1_000, 'screenshot action returns a JPEG', `${(((byId.get(3)?.screenshot?.length ?? 0) * 0.75) / 1024).toFixed(0)} KB`);
    check(loop.invalidLines === 0 && loop.oversizedLines === 0, 'every agent-loop line is a valid SandboxEvent');

    console.log('\n[4c] Agent loop: anything but the 3 read-only actions is refused');
    const evil = await runImage(startLine(DEMO_URL, false), 90_000, {
      commands: [{ type: 'action', id: 1, action: 'goto', url: 'https://example.com' }],
      then: 'close',
    });
    check(evil.exitCode !== 0 && evil.error === 'invalid command', '"goto" ends the session with an error', `exit ${evil.exitCode}, "${evil.error}"`);
    check(evil.actionResults.length === 0, 'no action_result for a forbidden command');
    const typing = await runImage(startLine(DEMO_URL, false), 90_000, {
      commands: [{ type: 'action', id: 1, action: 'scroll', direction: 'down', text: 'hunter2' }],
      then: 'close',
    });
    check(typing.exitCode !== 0 && typing.error === 'invalid command', 'extra fields on an action are refused', `exit ${typing.exitCode}`);

    // Live-view performance.
    const ts = run.frames.map((fr) => fr.ts).filter((t): t is number => typeof t === 'number');
    const spanS = ts.length > 1 ? (ts[ts.length - 1]! - ts[0]!) / 1000 : 0;
    const fps = spanS > 0 ? (ts.length - 1) / spanS : 0;
    const gaps = ts.slice(1).map((t, i) => t - ts[i]!).sort((a, b) => a - b);
    const lat = run.frames.filter((fr) => fr.ts !== undefined).map((fr) => fr.receivedAt - fr.ts!).sort((a, b) => a - b);
    const sizes = run.frames.map((fr) => fr.bytes).sort((a, b) => a - b);
    console.log('\n[5] Live view');
    console.log(`  frames: ${run.frames.length} over ${spanS.toFixed(1)} s → ${fps.toFixed(1)} fps (min gap ${gaps[0] ?? '-'} ms)`);
    console.log(`  latency (capture → received): median ${pct(lat, 50)} ms, p95 ${pct(lat, 95)} ms`);
    console.log(`  frame size: median ${(pct(sizes, 50) / 1024).toFixed(0)} KB, max ${((sizes[sizes.length - 1] ?? 0) / 1024).toFixed(0)} KB`);
    check(gaps.length === 0 || gaps[0]! >= 195, 'frame rate capped at ~5 fps');
    check((sizes[sizes.length - 1] ?? 0) * (4 / 3) <= 200_000, 'every frame under the 200 KB cap');
  } finally {
    demo.kill();
  }

  console.log(failures.length ? `\n✖ ${failures.length} check(s) failed: ${failures.join('; ')}` : '\n✔ All sandbox checks passed');
  process.exit(failures.length ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
