import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeUrl } from '../src/sources/feeds/normalize';
import { buildFeedFile, parseOpenphish, parsePhishunt } from '../src/sources/feeds/parsers';
import { lookup } from '../src/sources/feeds/index';
import { checkUrl } from '../src/sources/feedSource';

test('normalizeUrl: case, fragment, default port, trailing slash, query kept', () => {
  const want = 'https://evil.example/login?a=1&b=2';
  assert.equal(normalizeUrl('HTTPS://EVIL.example:443/login/?a=1&b=2#frag'), want);
  assert.equal(normalizeUrl('http://evil.example:80'), 'http://evil.example');
  assert.equal(normalizeUrl('http://evil.example:8080/x'), 'http://evil.example:8080/x');
  assert.equal(normalizeUrl('http://evil.example/'), 'http://evil.example');
  assert.equal(normalizeUrl('http://bank.com@evil.example/x'), 'http://evil.example/x');
});

test('normalizeUrl rejects non-http(s)', () => {
  for (const u of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.example', 'not a url']) assert.equal(normalizeUrl(u), null);
});

test('parsers drop bad rows and produce the same file shape for every source', () => {
  const ph = parsePhishunt(JSON.stringify([{ url: 'https://a.example/x', company: 'Maybank', score: 92.4, first_seen: '2026-12-05T21:00:00Z' }, { url: 'javascript:1' }, 5]));
  const op = parseOpenphish('https://b.example/y\n\nftp://nope\n');
  assert.equal(ph.entries.length, 1);
  assert.equal(ph.dropped, 2);
  assert.equal(ph.entries[0]!.score, 92);
  assert.equal(op.entries.length, 1);
  const a = buildFeedFile({ source: 'phishunt', category: 'phishing', upstreamUrl: 'u', license: 'l' }, ph.entries);
  const b = buildFeedFile({ source: 'openphish', category: 'phishing', upstreamUrl: 'u', license: 'l' }, op.entries);
  assert.deepEqual(Object.keys(a), Object.keys(b));
  assert.deepEqual(Object.keys(a.entries[0]!), Object.keys(b.entries[0]!));
  assert.throws(() => parsePhishunt('{}'));
});

test('buildFeedFile de-dupes by urlNorm and sorts', () => {
  const o = parseOpenphish('https://z.example/\nhttps://a.example\nhttps://z.example');
  const f = buildFeedFile({ source: 'openphish', category: 'phishing', upstreamUrl: 'u', license: 'l' }, o.entries);
  assert.deepEqual(f.entries.map((e) => e.urlNorm), ['https://a.example', 'https://z.example']);
  assert.equal(f.count, 2);
});

test('demo phishing URL is a malicious exact hit offline, via local feed', async () => {
  const r = await checkUrl('http://localhost:5002/s/kenari-parking/');
  assert.equal(r.status, 'malicious');
  assert.match(r.detail ?? '', /local/);
});

test('same host, other path = host-only match; a different port on localhost is untouched', () => {
  const l = lookup('http://localhost:5002/other');
  assert.equal(l.exact.length, 0);
  assert.equal(l.host.length, 1);
  const safe = lookup('http://localhost:5001/');
  assert.equal(safe.exact.length + safe.host.length, 0);
});

test('with no downloaded feeds the answer is unknown, never clean', async () => {
  const r = await checkUrl('https://example.com');
  if (lookup('https://example.com').freshSources.length === 0) assert.equal(r.status, 'unknown');
  else assert.equal(r.status, 'clean');
});
