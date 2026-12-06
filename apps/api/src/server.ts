import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { ScanRequest, WsInput, type ScanResponse, type WsEvent } from '@safe-qr/shared';
import { env } from './env';
import { config } from './config';
import { cacheKey, getCached, setCached } from './cache';
import { runPipeline } from './pipeline';
import { isAvailable as sandboxAvailable } from './sandbox/pool';
import { createMessageLimiter, scanRateLimit } from './security/rateLimit';
import { activeSessionCount, claimSession, createSession, endSession, type Session } from './security/sessions';
import { assertPublicUrl, isDemoAllowed } from './security/ssrf';
import { SYNC_EVERY_MS } from './sources/feeds/sources';
import { syncAll } from './sources/feeds/sync';

const app = express();
app.disable('x-powered-by');

// CORS: only the web app's origin.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowed = origin === env.WEB_ORIGIN;
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(allowed ? 204 : 403);
    return;
  }
  next();
});

app.use(express.json({ limit: '4kb' }));

app.get('/health', async (_req, res) => {
  res.json({ ok: true, sandboxAvailable: await sandboxAvailable(), rulesLoaded: config.rules.length });
});

app.post('/scan', scanRateLimit, async (req: Request, res: Response) => {
  const parsed = ScanRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  const url = new URL(parsed.data.url);
  // The server decides: deep scan only if the sandbox is up, and never for dev-only demo hosts
  // (a cloud sandbox can't reach localhost, so it would only fail).
  const deepScan = parsed.data.deepScan && !isDemoAllowed(url) && (await sandboxAvailable());

  const cached = getCached(cacheKey(url, deepScan));
  if (cached) {
    const body: ScanResponse = { cached: true, verdict: cached };
    res.json(body);
    return;
  }

  if (activeSessionCount() >= env.MAX_ACTIVE_SCANS) {
    res.status(429).json({ error: 'Busy right now. Try again shortly.' });
    return;
  }

  try {
    await assertPublicUrl(url);
  } catch {
    res.status(400).json({ error: 'This link cannot be scanned' });
    return;
  }

  const session = createSession({
    ip: req.socket.remoteAddress ?? '',
    url: url.href,
    deepScanRequested: parsed.data.deepScan,
    deepScan,
  });
  console.log(`[scan] ${url.hostname} deep=${deepScan}`);
  const body: ScanResponse = { cached: false, sessionId: session.id, deepScan };
  res.json(body);
});

// Generic errors only (e.g. malformed JSON).
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number' ? err.status : 500;
  res.status(status >= 400 && status < 500 ? status : 500).json({ error: status < 500 ? 'Invalid request' : 'Server error' });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });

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
  if (req.headers.origin !== env.WEB_ORIGIN) return reject('403 Forbidden');
  const session = claimSession(reqUrl.searchParams.get('session') ?? '', req.socket.remoteAddress ?? '');
  if (!session) return reject('401 Unauthorized');
  wss.handleUpgrade(req, socket, head, (ws) => void handleStream(ws, session));
});

async function handleStream(ws: WebSocket, session: Session): Promise<void> {
  const abort = new AbortController();
  const emit = (e: WsEvent) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(e));
  };
  const allowMessage = createMessageLimiter(10);

  ws.on('close', () => abort.abort());
  ws.on('message', (data) => {
    if (!allowMessage()) return ws.close(1008, 'rate limited');
    let raw: unknown;
    try {
      raw = JSON.parse(data.toString());
    } catch {
      return ws.close(1008, 'invalid');
    }
    const input = WsInput.safeParse(raw);
    if (!input.success) return ws.close(1008, 'invalid');
    // TODO (interactive mode): forward to the sandbox only if settings allow it AND the verdict is safe.
  });

  if (session.deepScanRequested && !session.deepScan) {
    emit({ type: 'notice', text: 'Deep scan unavailable, quick check only' });
  }

  try {
    const { verdict, complete } = await runPipeline(session, emit, abort.signal);
    emit({ type: 'verdict', verdict });
    if (complete) setCached(cacheKey(new URL(session.url), session.deepScan), verdict);
  } catch (err) {
    console.error('[stream] pipeline crashed:', (err as Error).message);
    emit({ type: 'error', message: 'Scan failed' });
  } finally {
    endSession(session.id);
    if (ws.readyState === ws.OPEN) ws.close(1000, 'done');
  }
}

// Threat feeds: sync at startup (non-blocking) and then hourly. Each source's own minIntervalMs decides if it downloads.
const syncFeeds = () =>
  void syncAll().then((rs) => {
    for (const r of rs) if (r.status === 'failed') console.warn(`[feeds] ${r.id}: ${r.reason}`);
  });
syncFeeds();
setInterval(syncFeeds, SYNC_EVERY_MS).unref();

server.listen(env.PORT, () => {
  console.log(`[api] listening on :${env.PORT} · ${config.rules.length} rules loaded · web origin ${env.WEB_ORIGIN}`);
});
