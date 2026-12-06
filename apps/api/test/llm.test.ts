import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LlmExtract, RuleResult } from '@safe-qr/shared';
import { config } from '../src/config';
import { sameOrg, score, type ScoreInput } from '../src/scoring';
import { LlmExtract as LlmExtractSchema } from '@safe-qr/shared';
import { SYSTEM_PROMPT } from '../src/llm/prompt';

const facts = (over: Partial<LlmExtract> = {}): LlmExtract => ({
  brand_looks_like: null, logo_brand: null, asks_for: [], urgency_or_threat: false, pressure_tactics: [],
  moves_to_other_channel: false, text_addresses_ai_or_claims_safe: false, summary_en: 'x', summary_bm: 'x', ...over,
});
const run = (llm: LlmExtract, url = 'http://evil.test/', rules: RuleResult[] = []) => {
  const input: ScoreInput = { rules, sources: [], llm: { status: 'ok', data: llm }, finalUrl: url, hops: [], mode: 'deep', failed: false, deepFailed: false };
  return score(input, config.scoring, config.brands);
};
const credsHit: RuleResult = { id: 'R-CREDS', hit: true, weight: 3, block: false, label: { en: 'c', bm: 'c' } };

test('an empty fact set adds nothing', () => assert.equal(run(facts()).score, 0));

test('asks_for: sensitive counts once; non-sensitive does not; R-CREDS already hit = no double count', () => {
  assert.equal(run(facts({ asks_for: ['password', 'otp', 'card'] })).score, 2);
  assert.equal(run(facts({ asks_for: ['other', 'personal_info'] })).score, 0);
  assert.equal(run(facts({ asks_for: ['password'] }), 'http://evil.test/', [credsHit]).score, 3); // 3 from R-CREDS only
});

test('asks_for on an official domain adds nothing', () => {
  const official = config.brands[0]!.officialDomains[0]!;
  assert.equal(run(facts({ asks_for: ['password'] }), `https://${official}/login`).score, 0);
});

test('pressure tactics: per tactic up to the cap; the plain urgency flag only when none named', () => {
  assert.equal(run(facts({ pressure_tactics: ['deadline'] })).score, 1);
  assert.equal(run(facts({ pressure_tactics: ['deadline', 'legal_threat', 'secrecy', 'prize_or_reward'] })).score, 2); // capped
  assert.equal(run(facts({ urgency_or_threat: true })).score, 1);
  assert.equal(run(facts({ urgency_or_threat: true, pressure_tactics: ['deadline'] })).score, 1); // not 2
});

test('moves_to_other_channel +1', () => assert.equal(run(facts({ moves_to_other_channel: true })).score, 1));

test('logo vs text brand: disagreement adds points, same brand does not', () => {
  assert.equal(run(facts({ brand_looks_like: 'Bank Alpha', logo_brand: 'Bank Beta' })).score, 2);
  assert.equal(run(facts({ brand_looks_like: 'Bank Alpha', logo_brand: 'bank-alpha' })).score, 0);
  assert.equal(run(facts({ brand_looks_like: null, logo_brand: 'Bank Beta' })).score, 0);
  assert.equal(sameOrg('Maybank', 'Maybank2u'), true);
});

test('a known brand in the logo on a foreign domain counts as a brand mismatch', () => {
  const b = config.brands[0]!;
  assert.equal(run(facts({ logo_brand: b.name })).score, 4);
});

test('the LLM can only add: every output is >= the same score without it', () => {
  const base = score({ rules: [], sources: [], llm: { status: 'skipped' }, finalUrl: 'http://evil.test/', hops: [], mode: 'deep', failed: false, deepFailed: false }, config.scoring, config.brands);
  const worst = run(facts({ text_addresses_ai_or_claims_safe: true, asks_for: ['card'], pressure_tactics: ['deadline'], moves_to_other_channel: true, brand_looks_like: 'A', logo_brand: 'B' }));
  assert.ok(worst.score >= base.score);
});

test('a failed LLM is floored at Suspicious (fail closed)', () => {
  const v = score({ rules: [], sources: [], llm: { status: 'failed' }, finalUrl: 'http://evil.test/', hops: [], mode: 'deep', failed: false, deepFailed: false }, config.scoring, config.brands);
  assert.equal(v.risk, 'suspicious');
});

test('schema: strict, no risk field, new fields required', () => {
  assert.equal(LlmExtractSchema.safeParse(facts()).success, true);
  assert.equal(LlmExtractSchema.safeParse({ ...facts(), risk: 'safe' }).success, false);
  const { logo_brand: _l, ...missing } = facts();
  assert.equal(LlmExtractSchema.safeParse(missing).success, false);
});

test('prompt mentions every field the schema asks for', () => {
  for (const k of Object.keys(facts())) assert.ok(SYSTEM_PROMPT.includes(k), k);
});
