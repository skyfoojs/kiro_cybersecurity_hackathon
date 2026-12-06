import './_env';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { _resetUrlhausCache, checkUrlWith } from '../src/sources/urlhaus';

type Call = { url: string; init: RequestInit };
function deps(status: number, body: unknown, calls: Call[] = []) {
  return {
    key: 'k',
    now: () => 0,
    fetcher: async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    },
  };
}

beforeEach(() => _resetUrlhausCache());

test('listed + online = malicious; listed + offline = suspicious; not listed = clean', async () => {
  // Shapes taken from real URLhaus answers.
  const online = { query_status: 'ok', url_status: 'online', threat: 'malware_download', tags: ['elf', 'mirai'] };
  const r1 = await checkUrlWith('https://a.example/', deps(200, online));
  assert.equal(r1.status, 'malicious');
  assert.match(r1.detail ?? '', /malware download/);
  _resetUrlhausCache();
  assert.equal((await checkUrlWith('https://b.example/', deps(200, { ...online, url_status: 'offline' }))).status, 'suspicious');
  _resetUrlhausCache();
  assert.equal((await checkUrlWith('https://c.example/', deps(200, { query_status: 'no_results' }))).status, 'clean');
});

test('bad key, invalid URL, rate limit, errors and junk are unknown, never clean', async () => {
  const cases: [number, unknown][] = [
    [403, { query_status: 'unknown_auth_key' }],
    [200, { query_status: 'invalid_url' }],
    [429, {}],
    [500, {}],
    [200, 'not json'],
    [200, { nope: true }],
  ];
  for (const [status, body] of cases) {
    _resetUrlhausCache();
    assert.equal((await checkUrlWith('https://x.example/', deps(status, body))).status, 'unknown', `${status} ${JSON.stringify(body)}`);
  }
});

test('no key = no request; sends the URL as a form field with the Auth-Key header; caches answers', async () => {
  const calls: Call[] = [];
  assert.equal((await checkUrlWith('https://a.example/', { ...deps(200, {}, calls), key: undefined })).status, 'unknown');
  assert.equal(calls.length, 0);
  const d = deps(200, { query_status: 'no_results' }, calls);
  await checkUrlWith('https://a.example/x?y=1', d);
  await checkUrlWith('https://a.example/x?y=1', d);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, 'https://urlhaus-api.abuse.ch/v1/url/');
  assert.equal((calls[0]?.init.headers as Record<string, string>)['Auth-Key'], 'k');
  assert.equal(new URLSearchParams(String(calls[0]?.init.body)).get('url'), 'https://a.example/x?y=1');
});
