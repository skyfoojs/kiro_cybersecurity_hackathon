import './_env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuleResult, SourceResult } from '@safe-qr/shared';
import { config } from '../src/config';
import { score, type ScoreInput } from '../src/scoring';

const rule = (id: string, weight: number, block = false): RuleResult => ({
  id,
  hit: true,
  weight,
  block,
  label: { en: id, bm: id },
});

const input = (rules: RuleResult[], sources: SourceResult[] = []): ScoreInput => ({
  rules,
  sources,
  llm: { status: 'skipped' },
  review: { status: 'skipped' },
  finalUrl: 'https://phish.example/',
  hops: [],
  mode: 'deep',
  failed: false,
  deepFailed: false,
});

const order = (v: { reasons: { en: string }[] }) => v.reasons.map((r) => r.en);

test('reasons come strongest first: the weak free-hosting hit no longer leads (site-2 case)', () => {
  // Discovery order as the pipeline emits it: R-FREEHOST (R1) first, then the R2 page rules.
  const v = score(input([rule('R-FREEHOST', 1), rule('R-JSREDIR', 2), rule('R-CREDS', 3), rule('R-POST', 3), rule('R-HIDDEN', 2)]), config.scoring, config.brands);
  assert.deepEqual(order(v), ['R-CREDS', 'R-POST', 'R-JSREDIR', 'R-HIDDEN', 'R-FREEHOST']);
});

test('decisive reasons lead: "listed as dangerous" beats any rule hit', () => {
  const v = score(input([rule('R-FREEHOST', 1), rule('R-CREDS', 3)], [{ name: 'google-safe-browsing', status: 'malicious' }]), config.scoring, config.brands);
  assert.equal(v.risk, 'phishing');
  assert.match(order(v)[0]!, /google-safe-browsing/);
});

test('a block rule is the headline of a blocked verdict', () => {
  const v = score(input([rule('R-TLD', 1), rule('R-PRIV', 0, true)]), config.scoring, config.brands);
  assert.equal(v.risk, 'blocked');
  assert.equal(order(v)[0], 'R-PRIV');
});

test('sorting changes only the order: same reasons, same score', () => {
  const rules = [rule('R-FREEHOST', 1), rule('R-HIDDEN', 2), rule('R-CREDS', 3)];
  const a = score(input(rules), config.scoring, config.brands);
  const b = score(input([...rules].reverse()), config.scoring, config.brands);
  assert.equal(a.score, b.score);
  assert.deepEqual([...order(a)].sort(), [...order(b)].sort());
  assert.deepEqual(order(a), order(b));
});
