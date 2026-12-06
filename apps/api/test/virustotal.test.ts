import './_env';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { _resetVirusTotalState, checkUrlWith, vtUrlId } from '../src/sources/virustotal';

const NOW = Date.UTC(2026, 11, 6);
const nowS = Math.floor(NOW / 1000);

type Call = { url: string; headers: Record<string, string> };
function fakeFetch(status: number, body: unknown, calls: Call[] = []) {
  return async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
}
const report = (stats: Record<string, number>, ageDays = 1) => ({
  data: { attributes: { last_analysis_stats: { malicious: 0, suspicious: 0, harmless: 0, undetected: 0, ...stats }, last_analysis_date: nowS - ageDays * 86400 } },
});

beforeEach(() => _resetVirusTotalState());

test('no key = unknown, and no request is made', async () => {
  const calls: Call[] = [];
  const r = await checkUrlWith('https://a.example/', fakeFetch(200, report({ harmless: 70 }), calls), undefined, NOW);
  assert.equal(r.status, 'unknown');
  assert.equal(calls.length, 0);
});

test('looks up by base64url id (no padding) with the x-apikey header', async () => {
  const calls: Call[] = [];
  await checkUrlWith('https://a.example/', fakeFetch(200, report({ harmless: 70 }), calls), 'k', NOW);
  assert.equal(vtUrlId('https://a.example/'), 'aHR0cHM6Ly9hLmV4YW1wbGUv');
  assert.equal(calls[0]?.url, 'https://www.virustotal.com/api/v3/urls/aHR0cHM6Ly9hLmV4YW1wbGUv');
  assert.equal(calls[0]?.headers['x-apikey'], 'k');
});

test('engine counts map to malicious / suspicious / clean (threshold from scoring.json = 3)', async () => {
  const cases: [Record<string, number>, string][] = [
    [{ malicious: 7, harmless: 60 }, 'malicious'],
    [{ malicious: 3, harmless: 60 }, 'malicious'],
    [{ malicious: 2, harmless: 60 }, 'suspicious'],
    [{ suspicious: 1, harmless: 60 }, 'suspicious'],
    [{ harmless: 60, undetected: 10 }, 'clean'],
  ];
  for (const [stats, want] of cases) {
    _resetVirusTotalState();
    const r = await checkUrlWith('https://a.example/', fakeFetch(200, report(stats)), 'k', NOW);
    assert.equal(r.status, want, JSON.stringify(stats));
  }
});

test('stale, missing or failed answers are unknown, never clean', async () => {
  const cases: [number, unknown][] = [
    [200, report({ harmless: 60 }, 90)], // analysis too old
    [200, report({})], // no engines answered
    [404, { error: { code: 'NotFoundError' } }], // not in VirusTotal (we never submit)
    [401, {}],
    [429, {}],
    [500, {}],
    [200, 'not json'],
    [200, { data: { attributes: { last_analysis_stats: { malicious: 'lots' } } } }],
  ];
  for (const [status, body] of cases) {
    _resetVirusTotalState();
    const r = await checkUrlWith('https://a.example/', fakeFetch(status, body), 'k', NOW);
    assert.equal(r.status, 'unknown', `${status} ${JSON.stringify(body).slice(0, 60)}`);
  }
});

test('answers are cached, and the free-tier cap (4/min) gives unknown instead of calling', async () => {
  const calls: Call[] = [];
  const f = fakeFetch(200, report({ harmless: 60 }), calls);
  await checkUrlWith('https://a.example/', f, 'k', NOW);
  await checkUrlWith('https://a.example/', f, 'k', NOW);
  assert.equal(calls.length, 1, 'second lookup of the same URL comes from the cache');
  for (const host of ['b', 'c', 'd']) await checkUrlWith(`https://${host}.example/`, f, 'k', NOW);
  const capped = await checkUrlWith('https://e.example/', f, 'k', NOW);
  assert.equal(calls.length, 4);
  assert.equal(capped.status, 'unknown');
});
