import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RuleDef } from '@safe-qr/shared';
import { matchFreeHost } from '../src/rules/R-FREEHOST';
import { certCoversHost } from '../src/rules/cert';
import { ruleResult } from '../src/rules/types';
import { R_FREEHOST } from '../src/rules/R-FREEHOST';
import { R_CERTMISMATCH } from '../src/rules/R-CERTMISMATCH';
import { R_HOPS } from '../src/rules/R-HOPS';
import { R_TLS } from '../src/rules/R-TLS';
import type { RuleContext } from '../src/rules/types';
import type { PeerCertificate } from 'node:tls';

const suffixes = ['pages.dev', 'github.io'];

test('R-FREEHOST matching', () => {
  assert.equal(matchFreeHost('evil.pages.dev', suffixes), 'pages.dev');
  assert.equal(matchFreeHost('EVIL.Pages.DEV', suffixes), 'pages.dev');
  assert.equal(matchFreeHost('pages.dev', suffixes), null);
  assert.equal(matchFreeHost('notpages.dev', suffixes), null);
  assert.equal(matchFreeHost('example.com', suffixes), null);
});

const def = (id: string, weight: number, params: Record<string, unknown> = {}): RuleDef => ({
  id, enabled: true, phase: 'R1', weight, params,
  label: { en: 'l', bm: 'l' }, detailTemplate: { en: '{suffix} {names} {host} {count}{shortener} {reason}', bm: '{reason}' },
});
const ctx = (finalUrl: string, hops: RuleContext['hops'] = []): RuleContext => {
  const u = new URL(finalUrl);
  return { inputUrl: u, chain: [u], hops, finalUrl: u, redirectStop: null, certs: new Map(), brands: [], page: null };
};

test('R-FREEHOST rule: hit and non-hit on demo hosts', async () => {
  assert.equal((await R_FREEHOST.run(ctx('https://evil.pages.dev/x'), def('R-FREEHOST', 1))).hit, true);
  assert.equal((await R_FREEHOST.run(ctx('http://localhost:5002/'), def('R-FREEHOST', 1))).hit, false);
});

test('certCoversHost: SAN match, mismatch, wildcard match and non-match', () => {
  const cert = (san: string) => ({ subject: { CN: 'x' }, subjectaltname: san }) as unknown as PeerCertificate;
  assert.equal(certCoversHost('shop.example', cert('DNS:shop.example')), true);
  assert.equal(certCoversHost('pay.example', cert('DNS:shop.example')), false);
  assert.equal(certCoversHost('a.example.com', cert('DNS:*.example.com')), true);
  assert.equal(certCoversHost('a.b.example.com', cert('DNS:*.example.com')), false);
});

test('R-CERTMISMATCH and R-TLS never error on http demo hosts', async () => {
  const c = ctx('http://localhost:5002/');
  assert.equal((await R_CERTMISMATCH.run(c, def('R-CERTMISMATCH', 2))).hit, false);
  const tls = await R_TLS.run(c, def('R-TLS', 1, {
    minCertAgeDays: 7, severeWeight: 2,
    reasons: { noTls: { en: 'no tls', bm: 'tiada' }, selfSigned: { en: 's', bm: 's' }, freshCert: { en: 'f', bm: 'f' } },
  }));
  assert.equal(tls.hit, true); // plain http is "no TLS"
  assert.equal(tls.weight, 2); // severe tier
});

test('R-HOPS tiers: one signal = base weight, both = bothWeight', async () => {
  const p = { maxRedirects: 3, shorteners: ['bit.ly'], bothWeight: 2 };
  const hops = (n: number) => Array.from({ length: n + 1 }, (_, i) => ({ index: i, url: `http://a.example/${i}`, status: 302, kind: (i < n ? 'http' : 'final') as 'http' | 'final' }));
  const many = await R_HOPS.run(ctx('http://a.example/', hops(4)), def('R-HOPS', 1, p));
  assert.equal(many.weight, 1);
  const both = { ...ctx('http://bit.ly/x', hops(4)) };
  assert.equal((await R_HOPS.run(both, def('R-HOPS', 1, p))).weight, 2);
});

test('ruleResult weight override', () => {
  assert.equal(ruleResult(def('R-X', 1), true, {}, { weight: 5 }).weight, 5);
});
