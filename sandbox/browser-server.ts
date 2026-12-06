/**
 * Runs INSIDE a throwaway Vercel Sandbox microVM. Untrusted zone: it holds no secrets.
 *
 * Protocol (JSON lines):
 *   stdin  ← SandboxCommand: one 'start' { url, blockedRanges }, then (after 'facts') optional
 *            READ-ONLY 'action's for the LLM agent loop (scroll / screenshot / find_inputs), then 'done'
 *   stdout → SandboxEvent: 'frame' (live JPEG), 'screenshot', 'facts', 'action_result', 'error'
 *
 * 1. Scripted run: load the URL → let redirects settle → scroll → outline risky inputs → send facts.
 * 2. Agent loop: answer actions one at a time until 'done', stdin closes, the idle timeout or the
 *    action cap. There is no goto, click or type: any other command ends the session with an error.
 * Downloads blocked, permissions denied.
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import readline from 'node:readline';
import { chromium, devices, type CDPSession, type Page } from 'playwright';
// Type-only: erased at runtime, so the image doesn't need @safe-qr/shared.
import type { HopKind, PageFacts, SandboxActionCommand, SandboxEvent, SandboxStartCommand } from '@safe-qr/shared';

const HARD_LIMIT_MS = 75_000; // the API also kills this command at 80s
const ACTION_IDLE_MS = 25_000; // no command for this long (the LLM is thinking) → end the session
const ACTIONS_DEADLINE_MS = HARD_LIMIT_MS - 8_000; // after this, actions answer ok:false so the LLM reports
const MAX_ACTIONS = 8; // keep in sync with SANDBOX_MAX_ACTIONS in @safe-qr/shared
const MAX_COMMAND_CHARS = 10_000;
const SCROLL_PX = 700;
const FRAME_INTERVAL_MS = 200; // cap: ~5 fps
const FRAME_QUALITY = 60;
const SETTLE_MS = 2_500;
const MAX_SETTLE_ROUNDS = 4;
// Keep in sync with SANDBOX_LIMITS in @safe-qr/shared (runtime import impossible: the image has no shared package).
const MAX_FRAME_CHARS = 200_000;
const MAX_FACTS_CHARS = 100_000;
const MAX_SCREENSHOT_CHARS = 400_000;

// stdout carries protocol lines ONLY. Everything human-readable goes to stderr.
const log = (...args: unknown[]) => console.error('[browser]', ...args);
console.log = log;
console.info = log;
console.warn = log;

const writeLine = (e: SandboxEvent): boolean => process.stdout.write(`${JSON.stringify(e)}\n`);
const fail = (message: string, code = 1): never => {
  writeLine({ type: 'error', message: message.slice(0, 500) });
  process.exit(code);
};
const startedAt = Date.now();
setTimeout(() => fail('hard time limit reached', 2), HARD_LIMIT_MS).unref();
// The API went away (command killed / pipe closed): stop immediately.
process.stdout.on('error', () => process.exit(3));

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/** One stdin line at a time, with a timeout. 'eof' = the API closed stdin. */
function makeLineReader() {
  const rl = readline.createInterface({ input: process.stdin });
  const queue: string[] = [];
  let ended = false;
  let wake: (() => void) | null = null;
  rl.on('line', (l) => {
    queue.push(l);
    wake?.();
  });
  rl.on('close', () => {
    ended = true;
    wake?.();
  });
  return async (timeoutMs: number): Promise<string | 'eof' | 'timeout'> => {
    for (;;) {
      const line = queue.shift();
      if (line !== undefined) return line;
      if (ended) return 'eof';
      const woke = await new Promise<boolean>((resolve) => {
        const t = setTimeout(() => {
          wake = null;
          resolve(false);
        }, timeoutMs);
        wake = () => {
          clearTimeout(t);
          wake = null;
          resolve(true);
        };
      });
      if (!woke) return 'timeout';
    }
  };
}
const nextLine = makeLineReader();

function parseJsonObject(line: string): Record<string, unknown> | null {
  if (line.length > MAX_COMMAND_CHARS) return null;
  try {
    const v: unknown = JSON.parse(line);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function readStart(): Promise<SandboxStartCommand> {
  const line = await nextLine(HARD_LIMIT_MS);
  const cmd = typeof line === 'string' && line !== 'eof' && line !== 'timeout' ? parseJsonObject(line) : null;
  const ranges = cmd?.blockedRanges as { v4?: unknown; v6?: unknown } | undefined;
  if (cmd?.type !== 'start' || typeof cmd.url !== 'string' || !Array.isArray(ranges?.v4) || !Array.isArray(ranges?.v6)) {
    return fail('invalid start command');
  }
  let u: URL;
  try {
    u = new URL(cmd.url);
  } catch {
    return fail('invalid start command');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return fail('invalid start command');
  return cmd as unknown as SandboxStartCommand;
}

/** Only the three read-only actions (or 'done') are accepted. Anything else is a protocol violation. */
function parseAgentCommand(line: string): SandboxActionCommand | 'done' | null {
  const cmd = parseJsonObject(line);
  if (!cmd) return null;
  if (cmd.type === 'done' && Object.keys(cmd).length === 1) return 'done';
  if (cmd.type !== 'action' || typeof cmd.id !== 'number' || !Number.isInteger(cmd.id) || cmd.id < 1 || cmd.id > 1_000) return null;
  const keys = Object.keys(cmd).sort().join(',');
  if (cmd.action === 'scroll' && (cmd.direction === 'up' || cmd.direction === 'down') && keys === 'action,direction,id,type') {
    return { type: 'action', id: cmd.id, action: 'scroll', direction: cmd.direction };
  }
  if ((cmd.action === 'screenshot' || cmd.action === 'find_inputs') && keys === 'action,id,type') {
    return { type: 'action', id: cmd.id, action: cmd.action };
  }
  return null;
}

// ---------------------------------------------------------------------------
// SSRF route guard (second layer; the Vercel Sandbox firewall is the first)
// ---------------------------------------------------------------------------

function makeGuard(ranges: SandboxStartCommand['blockedRanges']) {
  const list = new net.BlockList();
  for (const [cidrs, family] of [[ranges.v4, 'ipv4'], [ranges.v6, 'ipv6']] as const) {
    for (const cidr of cidrs) {
      const [addr, prefix] = cidr.split('/');
      if (addr && prefix) list.addSubnet(addr, Number(prefix), family);
    }
  }
  const isBlockedIp = (ip: string) => {
    const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return list.check(mapped[1], 'ipv4');
    const family = net.isIP(ip);
    return family === 4 ? list.check(ip, 'ipv4') : family === 6 ? list.check(ip, 'ipv6') : true;
  };
  const cache = new Map<string, Promise<boolean>>();
  return (hostname: string): Promise<boolean> => {
    const host = hostname.replace(/^\[|\]$/g, '');
    let p = cache.get(host);
    if (!p) {
      p = net.isIP(host)
        ? Promise.resolve(isBlockedIp(host))
        : dns
            .lookup(host, { all: true, verbatim: true })
            .then((addrs) => addrs.length === 0 || addrs.some((a) => isBlockedIp(a.address)))
            .catch(() => true); // unresolvable: fail closed
      cache.set(host, p);
    }
    return p;
  };
}

// ---------------------------------------------------------------------------
// In-page scripts. Plain strings (not functions) so the bundler can't inject helpers, and
// run in a CDP isolated world so the page can't tamper with the prototypes we rely on.
// ---------------------------------------------------------------------------

const COLLECT_JS = String.raw`(() => {
  const cut = (s, n) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const hidden = [];
  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor;
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
    }
    return 'rgb(255, 255, 255)';
  };
  for (const el of document.body ? document.body.querySelectorAll('*') : []) {
    if (hidden.length >= 200) break;
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(el.tagName)) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ');
    const text = cut(own, 2000);
    if (text.length < 3) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const isHidden =
      cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0 ||
      parseFloat(cs.fontSize) < 3 || r.right < 0 || r.bottom < -500 || r.left > innerWidth * 3 ||
      (r.width <= 1 && r.height <= 1) || cs.color === bgOf(el) ||
      (cs.clipPath && cs.clipPath.includes('inset(50%'));
    if (isHidden) hidden.push(text);
  }
  const meta = [];
  for (const m of document.querySelectorAll('meta[content]')) meta.push(cut(m.getAttribute('content'), 2000));
  for (const el of document.querySelectorAll('[alt],[aria-label],[title]')) {
    for (const a of ['alt', 'aria-label', 'title']) if (el.hasAttribute(a)) meta.push(cut(el.getAttribute(a), 2000));
  }
  const comments = [];
  const tw = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
  while (tw.nextNode() && comments.length < 200) comments.push(cut(tw.currentNode.textContent, 2000));
  return {
    title: cut(document.title, 2000),
    visibleText: (document.body ? document.body.innerText : '').slice(0, 20000),
    hiddenText: hidden,
    metaTexts: meta.filter(Boolean).slice(0, 200),
    comments: comments.filter(Boolean),
    inputs: [...document.querySelectorAll('input,textarea,select')].slice(0, 200).map((i) => ({
      type: cut((i.type || i.tagName).toLowerCase(), 50),
      name: cut(i.getAttribute('name') || i.id || '', 200),
      autocomplete: cut(i.getAttribute('autocomplete') || '', 100),
    })),
    forms: [...document.forms].slice(0, 50).map((f) => ({ action: (f.action || '').slice(0, 4096), method: cut(f.method || 'get', 10) })),
    inlineScripts: [...document.querySelectorAll('script:not([src])')].slice(0, 50).map((s) => (s.textContent || '').slice(0, 20000)),
  };
})()`;

/** Visible form inputs in the CURRENT view (for the find_inputs action). */
const FIND_INPUTS_JS = String.raw`(() => {
  const cut = (s, n) => (s || '').trim().slice(0, n);
  const out = [];
  for (const i of document.querySelectorAll('input,textarea,select')) {
    if (out.length >= 50) break;
    const r = i.getBoundingClientRect();
    const cs = getComputedStyle(i);
    const inView = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && r.width > 1 && r.height > 1;
    if (!inView || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    if ((i.type || '').toLowerCase() === 'hidden') continue;
    out.push({
      type: cut((i.type || i.tagName).toLowerCase(), 50),
      name: cut(i.getAttribute('name') || i.id || i.getAttribute('placeholder') || '', 200),
      autocomplete: cut(i.getAttribute('autocomplete') || '', 100),
    });
  }
  return out;
})()`;

const OUTLINE_RISKY_JS = String.raw`(() => {
  const risky = document.querySelectorAll('input[type=password],input[autocomplete*="cc-"],input[autocomplete="one-time-code"],input[name*=otp i],input[name*=pass i],input[name*=card i],input[name*=pin i],input[name*=tac i]');
  for (const el of risky) { el.style.outline = '3px solid #ef4444'; el.style.outlineOffset = '2px'; }
  return risky.length;
})()`;

async function evalIsolated<T>(cdp: CDPSession, expression: string): Promise<T> {
  const { frameTree } = (await cdp.send('Page.getFrameTree')) as { frameTree: { frame: { id: string } } };
  const { executionContextId } = (await cdp.send('Page.createIsolatedWorld', {
    frameId: frameTree.frame.id,
    worldName: 'safeqr',
  })) as { executionContextId: number };
  const res = (await cdp.send('Runtime.evaluate', { expression, contextId: executionContextId, returnByValue: true })) as {
    result: { value?: unknown };
    exceptionDetails?: unknown;
  };
  if (res.exceptionDetails) throw new Error('in-page script failed');
  return res.result.value as T;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const start = await readStart();
  const isBlockedHost = makeGuard(start.blockedRanges);

  // chromiumSandbox: false is acceptable ONLY because each scan runs in its own throwaway
  // Firecracker microVM, which is the isolation boundary. Chromium's setuid/namespace sandbox
  // isn't available to a non-root user in this image. Never run this outside the microVM.
  const browser = await chromium.launch({ headless: true, chromiumSandbox: false, args: ['--disable-dev-shm-usage'] });
  const context = await browser.newContext({
    ...devices['iPhone 13'],
    viewport: { width: 390, height: 844 },
    acceptDownloads: false,
    permissions: [],
    serviceWorkers: 'block',
  });

  const requestUrls: string[] = [];
  const downloads: string[] = [];

  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return route.abort('blockedbyclient');
    if (await isBlockedHost(url.hostname)) return route.abort('blockedbyclient');
    if (requestUrls.length < 500) requestUrls.push(url.href.slice(0, 4096));
    return route.continue();
  });

  const page: Page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  // Main-frame navigations: classify as http redirect, meta refresh or JS.
  // Meta refresh is detected from the previous document's HTML, read when its response arrives.
  const metaRefreshDocs = new Set<string>();
  const pendingNavs: { url: string; from: string; httpRedirect: boolean }[] = [];
  let initial = true;
  page.on('request', (req) => {
    if (!req.isNavigationRequest() || req.frame() !== page.mainFrame()) return;
    if (initial) {
      initial = false;
      return;
    }
    if (pendingNavs.length < 50) {
      pendingNavs.push({ url: req.url().slice(0, 4096), from: page.url(), httpRedirect: req.redirectedFrom() !== null });
    }
  });
  page.on('response', (res) => {
    const req = res.request();
    if (!req.isNavigationRequest() || req.frame() !== page.mainFrame()) return;
    res.text().then(
      (html) => {
        if (/<meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(html.slice(0, 200_000))) metaRefreshDocs.add(res.url());
      },
      () => undefined,
    );
  });
  page.on('download', (d) => {
    if (downloads.length < 20) downloads.push(d.suggestedFilename().slice(0, 500));
    void d.cancel();
  });
  page.on('dialog', (d) => void d.dismiss());

  // Live view: ≤5 fps, newest frame wins. Frames are DROPPED (never queued) while the
  // stdout pipe is backed up or a frame is too big, so we never build a backlog.
  let lastFrame = 0;
  let backedUp = false;
  let dropped = 0;
  process.stdout.on('drain', () => (backedUp = false));
  cdp.on('Page.screencastFrame', (f: { data: string; sessionId: number }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
    const now = Date.now();
    if (now - lastFrame < FRAME_INTERVAL_MS) return;
    if (backedUp || f.data.length > MAX_FRAME_CHARS) {
      dropped++;
      return;
    }
    lastFrame = now;
    backedUp = !writeLine({ type: 'frame', data: f.data, ts: now });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: FRAME_QUALITY, maxWidth: 390, maxHeight: 844 });

  try {
    await page.goto(start.url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  } catch (err) {
    // Blocked/failed first load: still report what we have.
    if (page.url() === 'about:blank') return fail(`page load failed: ${(err as Error).message.split('\n')[0]}`);
  }

  // Let meta/JS redirects play out.
  for (let i = 0; i < MAX_SETTLE_ROUNDS; i++) {
    const before = page.url();
    await page.waitForLoadState('networkidle', { timeout: SETTLE_MS }).catch(() => undefined);
    await page.waitForTimeout(SETTLE_MS);
    if (page.url() === before) break;
  }

  // Scripted look around: scroll, outline risky inputs, come back up.
  for (const dy of [400, 400, -800]) {
    await page.mouse.wheel(0, dy).catch(() => undefined);
    await page.waitForTimeout(500);
  }
  await evalIsolated<number>(cdp, OUTLINE_RISKY_JS).catch(() => 0);
  await page.waitForTimeout(800);

  const shot = await screenshotB64(page);
  if (shot) writeLine({ type: 'screenshot', data: shot });

  const dom = await evalIsolated<Omit<PageFacts, 'finalUrl' | 'navigations' | 'requestUrls' | 'downloads'>>(cdp, COLLECT_JS);
  const navigations: { url: string; kind: HopKind }[] = pendingNavs.map((n) => ({
    url: n.url,
    kind: n.httpRedirect ? 'http' : metaRefreshDocs.has(n.from) ? 'meta' : 'js',
  }));
  const facts: PageFacts = {
    ...dom,
    finalUrl: page.url().slice(0, 4096),
    navigations,
    requestUrls,
    downloads,
  };
  writeLine({ type: 'facts', facts: fitFacts(facts) });

  // Agent loop: the screencast keeps running, so the user watches the AI look around.
  let actions = 0;
  for (;;) {
    const line = await nextLine(ACTION_IDLE_MS);
    if (line === 'eof' || line === 'timeout') break;
    const cmd = parseAgentCommand(line);
    if (cmd === 'done') break;
    if (!cmd) return fail('invalid command'); // never guess: no goto / click / type exists
    actions++;
    if (actions > MAX_ACTIONS || Date.now() - startedAt > ACTIONS_DEADLINE_MS) {
      writeLine({ type: 'action_result', id: cmd.id, ok: false });
      continue;
    }
    try {
      if (cmd.action === 'scroll') {
        await page.mouse.wheel(0, cmd.direction === 'down' ? SCROLL_PX : -SCROLL_PX);
        await page.waitForTimeout(600);
        writeLine({ type: 'action_result', id: cmd.id, ok: true });
      } else if (cmd.action === 'screenshot') {
        const data = await screenshotB64(page);
        writeLine(data ? { type: 'action_result', id: cmd.id, ok: true, screenshot: data } : { type: 'action_result', id: cmd.id, ok: false });
      } else {
        const inputs = await evalIsolated<PageFacts['inputs']>(cdp, FIND_INPUTS_JS);
        writeLine({ type: 'action_result', id: cmd.id, ok: true, inputs: inputs.slice(0, 50) });
      }
    } catch (err) {
      log(`action ${cmd.action} failed: ${(err as Error).message.split('\n')[0]}`);
      writeLine({ type: 'action_result', id: cmd.id, ok: false });
    }
  }

  await cdp.send('Page.stopScreencast').catch(() => undefined);
  log(`done: ${actions} actions, dropped ${dropped} frames`);
  await browser.close();
}

/** JPEG of the current view that fits MAX_SCREENSHOT_CHARS, or null. */
async function screenshotB64(page: Page): Promise<string | null> {
  for (const quality of [60, 40, 25]) {
    const shot = await page.screenshot({ type: 'jpeg', quality }).catch(() => null);
    const data = shot?.toString('base64');
    if (data && data.length <= MAX_SCREENSHOT_CHARS) return data;
  }
  return null;
}

/** Shrink the bulkiest fields until the facts line fits MAX_FACTS_CHARS (the API drops bigger lines). */
function fitFacts(facts: PageFacts): PageFacts {
  let f = facts;
  const size = () => JSON.stringify({ type: 'facts', facts: f }).length;
  const shrinkers: ((x: PageFacts) => PageFacts)[] = [
    (x) => ({ ...x, inlineScripts: x.inlineScripts.map((s) => s.slice(0, 2_000)) }),
    (x) => ({ ...x, requestUrls: x.requestUrls.slice(0, 100).map((u) => u.slice(0, 300)) }),
    (x) => ({ ...x, visibleText: x.visibleText.slice(0, 8_000) }),
    (x) => ({ ...x, metaTexts: x.metaTexts.slice(0, 50).map((t) => t.slice(0, 300)) }),
    (x) => ({ ...x, inlineScripts: x.inlineScripts.slice(0, 10).map((s) => s.slice(0, 1_000)) }),
    (x) => ({ ...x, comments: x.comments.slice(0, 50).map((t) => t.slice(0, 300)) }),
    (x) => ({ ...x, hiddenText: x.hiddenText.slice(0, 50).map((t) => t.slice(0, 500)) }),
    (x) => ({ ...x, visibleText: x.visibleText.slice(0, 3_000), inlineScripts: [] }),
  ];
  for (const shrink of shrinkers) {
    if (size() <= MAX_FACTS_CHARS) break;
    f = shrink(f);
  }
  return f;
}

main().then(
  () => process.exit(0),
  (err: unknown) => fail(err instanceof Error ? err.message : 'sandbox error'),
);
