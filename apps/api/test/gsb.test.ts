import './_env';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { _resetGsbCache, checkUrlWith, decodeSearchUrlsResponse } from '../src/sources/gsb';

// Real responses captured from safebrowsing.googleapis.com/v5/urls:search for Google's own test pages.
const PHISHING = '0a310a2c746573747361666562726f7773696e672e61707073706f742e636f6d2f732f7068697368696e672e68746d6c120102120308ac02';
const MALWARE = '0a310a2b746573747361666562726f7773696e672e61707073706f742e636f6d2f732f6d616c776172652e68746d6c12020104120308ac02';
const NO_MATCH = '120308ac02';
const hex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));

beforeEach(() => _resetGsbCache());

test('decodes real v5 protobuf answers', () => {
  assert.deepEqual(decodeSearchUrlsResponse(hex(PHISHING)), {
    threats: [{ url: 'testsafebrowsing.appspot.com/s/phishing.html', types: [2] }],
    cacheSeconds: 300,
  });
  assert.deepEqual(decodeSearchUrlsResponse(hex(MALWARE)).threats[0]?.types, [1, 4]);
  assert.deepEqual(decodeSearchUrlsResponse(hex(NO_MATCH)), { threats: [], cacheSeconds: 300 });
});

test('malformed protobuf throws (the source turns it into unknown)', () => {
  assert.throws(() => decodeSearchUrlsResponse(hex('0a31')));
  assert.throws(() => decodeSearchUrlsResponse(hex('0b')));
});

function deps(status: number, body: Uint8Array | string, calls: string[] = []) {
  return {
    key: 'k',
    now: () => 0,
    fetcher: async (url: string) => {
      calls.push(url);
      return new Response(body, { status });
    },
  };
}

test('match = malicious with the threat type; no match = clean; errors = unknown', async () => {
  assert.equal((await checkUrlWith('https://p.example/', deps(200, hex(PHISHING)))).status, 'malicious');
  _resetGsbCache();
  assert.match((await checkUrlWith('https://m.example/', deps(200, hex(MALWARE)))).detail ?? '', /malware, potentially harmful app/);
  _resetGsbCache();
  assert.equal((await checkUrlWith('https://ok.example/', deps(200, hex(NO_MATCH)))).status, 'clean');
  for (const [status, body] of [[400, '{}'], [403, '{}'], [429, '{}'], [500, '{}'], [200, hex('0a31')]] as const) {
    _resetGsbCache();
    assert.equal((await checkUrlWith('https://x.example/', deps(status, body))).status, 'unknown', `${status}`);
  }
});

test('no key = unknown without a request; the URL and key go in the query string; answers are cached', async () => {
  const calls: string[] = [];
  assert.equal((await checkUrlWith('https://a.example/', { ...deps(200, hex(NO_MATCH), calls), key: undefined })).status, 'unknown');
  assert.equal(calls.length, 0);
  const d = deps(200, hex(NO_MATCH), calls);
  await checkUrlWith('https://a.example/?q=1', d);
  await checkUrlWith('https://a.example/?q=1', d);
  assert.equal(calls.length, 1);
  const q = new URL(calls[0]!).searchParams;
  assert.equal(q.get('urls'), 'https://a.example/?q=1');
  assert.equal(q.get('key'), 'k');
});
