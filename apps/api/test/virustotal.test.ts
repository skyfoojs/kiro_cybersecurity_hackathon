import './_env';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { _resetVirusTotalState, checkUrlWith, submissionUrl, vtUrlId, type VtDeps } from '../src/sources/virustotal';

const START = Date.UTC(2026, 11, 6);

type Call = { method: string; url: string; body?: string; headers: Record<string, string> };
type Reply = { status: number; body: unknown };

/** Scripted VirusTotal: answers by request, records calls, and a virtual clock that sleep() advances. */
function fakeVt(replies: { lookup?: Reply; submit?: Reply; analyses?: Reply[] }, mode: VtDeps['submitMode'] = 'no-query') {
  const calls: Call[] = [];
  let clock = START;
  const analyses = [...(replies.analyses ?? [])];
  const deps: VtDeps = {
    key: 'k',
    submitMode: mode,
    waitMs: 25_000,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetcher: async (url, init) => {
      calls.push({ method: init.method ?? 'GET', url, body: init.body as string | undefined, headers: init.headers as Record<string, string> });
      const r =
        init.method === 'POST' ? replies.submit : url.includes('/analyses/') ? analyses.shift() : replies.lookup;
      if (!r) return new Response('{}', { status: 500 });
      return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status });
    },
  };
  return { deps, calls, elapsed: () => clock - START };
}

const report = (stats: Record<string, number>, ageDays = 1) => ({
  status: 200,
  body: { data: { attributes: { last_analysis_stats: { malicious: 0, suspicious: 0, harmless: 0, undetected: 0, ...stats }, last_analysis_date: Math.floor(START / 1000) - ageDays * 86400 } } },
});
const notFound = { status: 404, body: { error: { code: 'NotFoundError' } } };
const submitted = { status: 200, body: { data: { type: 'analysis', id: 'u-abc-123' } } };
const analysis = (status: string, stats: Record<string, number> = {}) => ({ status: 200, body: { data: { attributes: { status, stats } } } });

beforeEach(() => _resetVirusTotalState());

test('no key = unknown, and no request is made', async () => {
  const vt = fakeVt({ lookup: report({ harmless: 70 }) });
  const r = await checkUrlWith('https://a.example/', { ...vt.deps, key: undefined }, { submit: true });
  assert.equal(r.status, 'unknown');
  assert.equal(vt.calls.length, 0);
});

test('known URL: looked up by base64url id (no padding) with x-apikey, never submitted', async () => {
  const vt = fakeVt({ lookup: report({ malicious: 7, harmless: 60 }) });
  const r = await checkUrlWith('https://a.example/', vt.deps, { submit: true });
  assert.equal(vtUrlId('https://a.example/'), 'aHR0cHM6Ly9hLmV4YW1wbGUv');
  assert.equal(vt.calls.length, 1);
  assert.equal(vt.calls[0]?.url, 'https://www.virustotal.com/api/v3/urls/aHR0cHM6Ly9hLmV4YW1wbGUv');
  assert.equal(vt.calls[0]?.headers['x-apikey'], 'k');
  assert.equal(r.status, 'malicious');
});

test('engine counts map to malicious / suspicious / clean (threshold from scoring.json = 3)', async () => {
  const cases: [Record<string, number>, string][] = [
    [{ malicious: 3, harmless: 60 }, 'malicious'],
    [{ malicious: 2, harmless: 60 }, 'suspicious'],
    [{ suspicious: 1, harmless: 60 }, 'suspicious'],
    [{ harmless: 60, undetected: 10 }, 'clean'],
  ];
  for (const [stats, want] of cases) {
    _resetVirusTotalState();
    const r = await checkUrlWith('https://a.example/', fakeVt({ lookup: report(stats) }).deps);
    assert.equal(r.status, want, JSON.stringify(stats));
  }
});

test('unknown URL + submit: POSTs it, polls the analysis, returns the fresh result', async () => {
  const vt = fakeVt({ lookup: notFound, submit: submitted, analyses: [analysis('completed', { malicious: 5, harmless: 50, undetected: 30 })] });
  const r = await checkUrlWith('https://phish.example/login', vt.deps, { submit: true });
  assert.equal(r.status, 'malicious');
  assert.match(r.detail ?? '', /fresh scan/);
  assert.deepEqual(vt.calls.map((c) => c.method), ['GET', 'POST', 'GET']);
  assert.equal(vt.calls[1]?.url, 'https://www.virustotal.com/api/v3/urls');
  assert.equal(vt.calls[2]?.url, 'https://www.virustotal.com/api/v3/analyses/u-abc-123');
});

test('privacy: no-query drops ?query, #fragment and credentials; full keeps the query', async () => {
  assert.equal(submissionUrl('https://u:p@x.example/a?token=SECRET#f', 'no-query'), 'https://x.example/a');
  assert.equal(submissionUrl('https://u:p@x.example/a?token=SECRET#f', 'full'), 'https://x.example/a?token=SECRET#f');
  const vt = fakeVt({ lookup: notFound, submit: submitted, analyses: [analysis('completed', { harmless: 60 })] });
  await checkUrlWith('https://x.example/a?token=SECRET', vt.deps, { submit: true });
  const posted = new URLSearchParams(vt.calls[1]?.body ?? '').get('url');
  assert.equal(posted, 'https://x.example/a');
});

test('unknown URL is NOT submitted without permission, or when VIRUSTOTAL_SUBMIT=off', async () => {
  for (const [opts, mode] of [[{}, 'no-query'], [{ submit: true }, 'off']] as const) {
    _resetVirusTotalState();
    const vt = fakeVt({ lookup: notFound, submit: submitted }, mode);
    const r = await checkUrlWith('https://new.example/', vt.deps, opts);
    assert.equal(r.status, 'unknown');
    assert.equal(vt.calls.filter((c) => c.method === 'POST').length, 0);
  }
});

test('analysis not finished before the wait ends = unknown, and it is not cached (retried next time)', async () => {
  const vt = fakeVt({ lookup: notFound, submit: submitted, analyses: [analysis('queued'), analysis('in-progress'), analysis('queued')] });
  const r = await checkUrlWith('https://slow.example/', vt.deps, { submit: true });
  assert.equal(r.status, 'unknown');
  assert.ok(vt.elapsed() <= 25_000, `waited ${vt.elapsed()} ms`);
  vt.calls.length = 0;
  await vt.deps.sleep(60_000); // the submission used this minute's quota
  await checkUrlWith('https://slow.example/', vt.deps, { submit: true });
  assert.ok(vt.calls.length > 0, 'not served from cache');
});

test('stale, missing or failed answers are unknown, never clean', async () => {
  const cases: Reply[] = [report({ harmless: 60 }, 90), report({}), { status: 401, body: {} }, { status: 429, body: {} }, { status: 500, body: {} }, { status: 200, body: 'not json' }];
  for (const lookup of cases) {
    _resetVirusTotalState();
    const r = await checkUrlWith('https://a.example/', fakeVt({ lookup }).deps);
    assert.equal(r.status, 'unknown', JSON.stringify(lookup).slice(0, 60));
  }
});

test('free-tier quota: a submission needs room for POST + 2 polls, otherwise it is skipped', async () => {
  const vt = fakeVt({ lookup: report({ harmless: 60 }) });
  await checkUrlWith('https://one.example/', vt.deps); // 1 request used
  await checkUrlWith('https://two.example/', vt.deps); // 2 used
  const unknown = fakeVt({ lookup: notFound, submit: submitted });
  const r = await checkUrlWith('https://three.example/', { ...unknown.deps, now: vt.deps.now }, { submit: true }); // lookup = 3 used, 1 left
  assert.equal(r.status, 'unknown');
  assert.match(r.detail ?? '', /rate limited, not submitted/);
  assert.equal(unknown.calls.filter((c) => c.method === 'POST').length, 0);
});

test('real answers are cached for an hour', async () => {
  const vt = fakeVt({ lookup: report({ harmless: 60 }) });
  await checkUrlWith('https://a.example/', vt.deps);
  await checkUrlWith('https://a.example/', vt.deps);
  assert.equal(vt.calls.length, 1);
});
