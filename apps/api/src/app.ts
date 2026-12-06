import http, { type IncomingMessage } from 'node:http';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { WsInput, WsScanStart, type WsErrorCode, type WsEvent } from '@safe-qr/shared';
import { env } from './env';
import { config } from './config';
import { cacheKey, getCached, setCached } from './cache';
import { runPipeline, type ScanJob } from './pipeline';
import { authFromOidcToken, isAvailable as sandboxAvailable } from './sandbox/pool';
import { clientIp } from './security/clientIp';
import { allowScan, createMessageLimiter } from './security/rateLimit';
import { assertPublicUrl, isDemoAllowed } from './security/ssrf';
import { SYNC_EVERY_MS } from './sources/feeds/sources';
import { syncAll } from './sources/feeds/sync';

/** The client must send its scan request this soon after connecting. */
const START_TIMEOUT_MS = 10_000;

let activeScans = 0;

const app = express();
app.disable('x-powered-by');

// CORS: only the web app's origins (exact match).
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowed = typeof origin === 'string' && env.WEB_ORIGIN.includes(origin);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(allowed ? 204 : 403);
    return;
  }
  next();
});

app.get('/health', async (_req, res) => {
  res.json({ ok: true, sandboxAvailable: await sandboxAvailable(), rulesLoaded: config.rules.length });
});

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

export const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

server.on('upgrade', (req, socket, head) => {
  const reject = (code: string) => {
    socket.write(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  };
  let reqUrl: URL;
  try {
    reqUrl = new URL(req.url ?? '', 'http://localhost');
  } catch {
    return reject('400 Bad Request');
  }
  if (reqUrl.pathname !== '/stream') return reject('404 Not Found');
  // Cross-site WebSocket hijacking guard: browsers always send Origin.
  if (!req.headers.origin || !env.WEB_ORIGIN.includes(req.headers.origin)) return reject('403 Forbidden');
  wss.handleUpgrade(req, socket, head, (ws) => handleConnection(ws, req));
});

/**
 * One socket = one scan. The FIRST message is the scan request (`WsScanStart`: url + deepScan,
 * the only scan inputs). Everything happens on this connection, so no state has to survive
 * between requests: that's what makes it work on serverless instances.
 */
function handleConnection(ws: WebSocket, req: IncomingMessage): void {
  const ip = clientIp(req);
  // On Vercel, the proxy passes this project's OIDC token on the request; the sandbox uses it.
  const oidc = req.headers['x-vercel-oidc-token'];
  const sandboxAuth = authFromOidcToken(typeof oidc === 'string' ? oidc : undefined);
  const abort = new AbortController();
  const allowMessage = createMessageLimiter(10);
  let started = false;

  const emit = (e: WsEvent) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(e));
  };
  const refuse = (code: WsErrorCode, message: string) => {
    emit({ type: 'error', code, message });
    ws.close(1008, code);
  };

  const startTimer = setTimeout(() => refuse('invalid', 'No scan request received'), START_TIMEOUT_MS);
  ws.on('close', () => {
    clearTimeout(startTimer);
    abort.abort();
  });

  ws.on('message', (data) => {
    if (!allowMessage()) return ws.close(1008, 'rate limited');
    let raw: unknown;
    try {
      raw = JSON.parse(data.toString());
    } catch {
      return refuse('invalid', 'Invalid message');
    }
    if (!started) {
      started = true;
      clearTimeout(startTimer);
      const parsed = WsScanStart.safeParse(raw);
      if (!parsed.success) return refuse('invalid', 'Invalid request');
      void startScan(parsed.data.url, parsed.data.deepScan);
      return;
    }
    const input = WsInput.safeParse(raw);
    if (!input.success) return ws.close(1008, 'invalid');
    // TODO (interactive mode): forward to the sandbox only if settings allow it AND the verdict is safe.
  });

  const startScan = async (rawUrl: string, deepScanRequested: boolean) => {
    if (!allowScan(ip)) return refuse('rate_limited', 'Too many scans. Try again in a minute.');
    const url = new URL(rawUrl);
    // The server decides: deep scan only if the sandbox is configured, and never for dev-only demo
    // hosts (a cloud sandbox can't reach localhost, so it would only fail).
    const deepScan = deepScanRequested && !isDemoAllowed(url) && (await sandboxAvailable());

    const cached = getCached(cacheKey(url, deepScan));
    if (cached) {
      emit({ type: 'started', deepScan, cached: true });
      emit({ type: 'verdict', verdict: cached });
      return ws.close(1000, 'done');
    }
    if (activeScans >= env.MAX_ACTIVE_SCANS) return refuse('busy', 'Busy right now. Try again shortly.');
    try {
      await assertPublicUrl(url);
    } catch {
      return refuse('blocked', 'This link cannot be scanned');
    }
    if (ws.readyState !== ws.OPEN) return;

    activeScans++;
    console.log(`[scan] ${url.hostname} deep=${deepScan}`);
    emit({ type: 'started', deepScan, cached: false });
    if (deepScanRequested && !deepScan) emit({ type: 'notice', text: 'Deep scan unavailable, quick check only' });
    const job: ScanJob = { url: url.href, deepScan, sandboxAuth };
    try {
      const { verdict, complete } = await runPipeline(job, emit, abort.signal);
      emit({ type: 'verdict', verdict });
      if (complete) setCached(cacheKey(url, deepScan), verdict);
    } catch (err) {
      console.error('[stream] pipeline crashed:', (err as Error).message);
      emit({ type: 'error', code: 'server', message: 'Scan failed' });
    } finally {
      activeScans--;
      if (ws.readyState === ws.OPEN) ws.close(1000, 'done');
    }
  };
}

let feedSyncStarted = false;
/** Threat feeds: sync now (non-blocking) and then hourly. Each source's own minIntervalMs decides if it downloads. */
export function startFeedSync(): void {
  if (feedSyncStarted) return;
  feedSyncStarted = true;
  const sync = () =>
    void syncAll().then((rs) => {
      for (const r of rs) if (r.status === 'failed') console.warn(`[feeds] ${r.id}: ${r.reason}`);
    });
  sync();
  setInterval(sync, SYNC_EVERY_MS).unref();
}

export { config, env };
