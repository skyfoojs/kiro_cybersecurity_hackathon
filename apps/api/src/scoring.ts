import type { Brand, Hop, LlmExtract, LocalizedText, RuleResult, ScoringConfig, SourceResult, ValidatorReview, Verdict, VerdictMode } from '@safe-qr/shared';
import { fillTemplate, hostMatchesAny, tryParseUrl } from './hosts';

export type LlmOutcome = { status: 'skipped' } | { status: 'failed' } | { status: 'ok'; data: LlmExtract };
/** The second model's review. skipped / failed = ignored: Claude's points then stand as they are. */
export type ValidatorOutcome = { status: 'skipped' } | { status: 'failed' } | { status: 'ok'; data: ValidatorReview };

export type ScoreInput = {
  rules: readonly RuleResult[];
  sources: readonly SourceResult[];
  llm: LlmOutcome;
  review?: ValidatorOutcome;
  finalUrl: string;
  hops: Hop[];
  mode: VerdictMode;
  /** The scan (or the deep part of it) timed out or crashed. */
  failed: boolean;
  deepFailed: boolean;
};

function fill(t: LocalizedText, vars: Record<string, string>): LocalizedText {
  return { en: fillTemplate(t.en, vars), bm: fillTemplate(t.bm, vars) };
}

function ruleReason(r: RuleResult): LocalizedText {
  if (!r.detail) return r.label;
  return { en: `${r.label.en}: ${r.detail.en}`, bm: `${r.label.bm}: ${r.detail.bm}` };
}

/** The LLM names a brand we know, and the final domain isn't one of its official domains. */
export function brandMismatch(brandLooksLike: string | null, finalUrl: string, brands: readonly Brand[]): Brand | null {
  if (!brandLooksLike) return null;
  const said = brandLooksLike.toLowerCase();
  const brand = brands.find(
    (b) => said.includes(b.name.toLowerCase()) || b.keywords.some((k) => said.includes(k.toLowerCase())),
  );
  const url = tryParseUrl(finalUrl);
  if (!brand || !url) return null; // unknown brand: no points either way
  return hostMatchesAny(url, brand.officialDomains) ? null : brand;
}

/** Two organisation names refer to the same thing if one contains the other once punctuation is gone. */
export function sameOrg(a: string, b: string): boolean {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const x = norm(a);
  const y = norm(b);
  return x === '' || y === '' || x === y || x.includes(y) || y.includes(x);
}

const readable = (items: readonly string[]) => items.map((i) => i.replace(/_/g, ' ')).join(', ');

/** One scored signal from Claude's facts. `fact` ties it to the validator's per-fact answer (null = not reviewable). */
type Contribution = { fact: keyof ValidatorReview | null; points: number; reason: LocalizedText };

/**
 * Points from the LLM's facts, one contribution per signal. They can only ADD: nothing here is ever negative.
 * Each signal is counted once, and signals the rules already cover are not counted twice.
 */
function llmContributions(
  llm: LlmExtract,
  finalUrl: string,
  hits: readonly RuleResult[],
  cfg: ScoringConfig,
  brands: readonly Brand[],
): Contribution[] {
  const p = cfg.llmPoints;
  const out: Contribution[] = [];

  if (llm.text_addresses_ai_or_claims_safe) {
    out.push({ fact: 'text_addresses_ai_or_claims_safe', points: p.claimsSafeOrAddressesAi, reason: cfg.messages.llmClaimsSafe });
  }

  // The page text or the logo names a known brand that this domain does not own.
  const fromText = brandMismatch(llm.brand_looks_like, finalUrl, brands);
  const mismatch = fromText ?? brandMismatch(llm.logo_brand, finalUrl, brands);
  if (mismatch) {
    out.push({ fact: fromText ? 'brand_looks_like' : null, points: p.brandMismatch, reason: fill(cfg.messages.llmBrandMismatch, { brand: mismatch.name }) });
  }

  // Logo and wording disagree about who the page is.
  if (llm.logo_brand && llm.brand_looks_like && !sameOrg(llm.logo_brand, llm.brand_looks_like)) {
    out.push({ fact: 'brand_looks_like', points: p.logoBrandMismatch, reason: cfg.messages.llmLogoMismatch });
  }

  // Sensitive requests. Skipped if R-CREDS already counted a credentials field, or the domain is an official one.
  const url = tryParseUrl(finalUrl);
  const official = url !== null && brands.some((b) => hostMatchesAny(url, b.officialDomains));
  const asks = [...new Set(llm.asks_for.filter((a) => cfg.sensitiveAsks.includes(a)))];
  if (asks.length > 0 && !official && !hits.some((r) => r.id === 'R-CREDS')) {
    out.push({ fact: 'asks_for', points: p.asksSensitive, reason: fill(cfg.messages.llmAsksSensitive, { asks: readable(asks) }) });
  }

  // Pressure: per distinct tactic up to a cap. The plain urgency flag only counts when no tactic was named.
  const tactics = [...new Set(llm.pressure_tactics)];
  if (tactics.length > 0) {
    out.push({ fact: 'pressure_tactics', points: Math.min(p.pressureTacticCap, tactics.length * p.pressureTactic), reason: fill(cfg.messages.llmPressure, { tactics: readable(tactics) }) });
  } else if (llm.urgency_or_threat) {
    out.push({ fact: 'urgency_or_threat', points: p.urgency, reason: cfg.messages.llmUrgency });
  }

  if (llm.moves_to_other_channel) {
    out.push({ fact: 'moves_to_other_channel', points: p.movesToOtherChannel, reason: cfg.messages.llmMovesChannel });
  }
  return out;
}

/**
 * The validator's safety rule: 'disagree' keeps only part of THAT fact's points (rounded up), never more.
 * It touches nothing else: rule and feed points are not here, so the score cannot drop below the floor.
 * 'agree', 'unsure', a missing review, or a failed one leave Claude's points unchanged.
 */
export function applyReview(items: readonly Contribution[], review: ValidatorOutcome | undefined, keeps: number): Contribution[] {
  return items.map((c) => {
    if (review?.status !== 'ok' || c.fact === null || review.data[c.fact] !== 'disagree') return c;
    return { ...c, points: Math.min(c.points, Math.ceil(c.points * keeps)) };
  });
}

/** Rank for reasons that end the decision on their own (block rules, "listed as dangerous", app downloads). */
const DECISIVE = 1_000;

/**
 * HANDOFF §8: hard overrides, then weighted points. The LLM can only ADD points.
 * Reasons are returned strongest first (what decided the verdict, then by points added), so the
 * verdict card's headline reason is the most serious one. Equal ranks keep the order they were found in.
 */
export function score(input: ScoreInput, cfg: ScoringConfig, brands: readonly Brand[]): Verdict {
  const hits = input.rules.filter((r) => r.hit);
  const ranked: { text: LocalizedText; rank: number }[] = [];
  const add = (text: LocalizedText, rank: number) => ranked.push({ text, rank });
  const apkOverride = cfg.overrides.apkDownloadIsPhishing;
  for (const r of hits) add(ruleReason(r), r.block || (r.id === 'R-DL' && apkOverride) ? DECISIVE : r.weight);
  const base = { finalUrl: input.finalUrl, hops: input.hops, mode: input.mode };
  const malicious = input.sources.filter((s) => s.status === 'malicious');
  const suspicious = input.sources.filter((s) => s.status === 'suspicious');
  // The same source can answer for several hops: one reason per source.
  const maliciousRank = cfg.overrides.sourceMaliciousIsPhishing ? DECISIVE : cfg.sourceSuspiciousPoints;
  for (const n of new Set(malicious.map((s) => s.name))) add(fill(cfg.messages.sourceMalicious, { source: n }), maliciousRank);
  for (const n of new Set(suspicious.map((s) => s.name))) add(fill(cfg.messages.sourceSuspicious, { source: n }), cfg.sourceSuspiciousPoints);
  // Strongest first; Array.prototype.sort is stable, so ties keep their discovery order.
  const reasons = (): LocalizedText[] => [...ranked].sort((a, b) => b.rank - a.rank).map((r) => r.text);

  // 1. Hard overrides
  if (hits.some((r) => r.block)) return { ...base, risk: 'blocked', score: 0, meter: 100, reasons: reasons() };
  const maxMeter = (risk: 'phishing', points: number): Verdict => ({ ...base, risk, score: points, meter: 100, reasons: reasons() });

  // 2. Weighted points
  let points = hits.reduce((sum, r) => sum + r.weight, 0);
  if (suspicious.length > 0) points += cfg.sourceSuspiciousPoints;
  // Without the override, a malicious hit still counts at least as much as a suspicious one.
  if (malicious.length > 0 && !cfg.overrides.sourceMaliciousIsPhishing) points += cfg.sourceSuspiciousPoints;

  if (input.llm.status === 'ok') {
    for (const c of applyReview(llmContributions(input.llm.data, input.finalUrl, hits, cfg, brands), input.review, cfg.validatorDisagreeKeeps)) {
      points += c.points;
      if (c.points > 0) add(c.reason, c.points);
    }
  }

  if (malicious.length > 0 && cfg.overrides.sourceMaliciousIsPhishing) return maxMeter('phishing', points);
  if (hits.some((r) => r.id === 'R-DL') && apkOverride) return maxMeter('phishing', points);

  // Fail closed: anything that didn't finish can never end up "safe".
  // Ranked like the points it forces, so it shows above weaker findings it outweighs.
  if (input.failed) add(cfg.messages.scanFailed, cfg.thresholds.suspicious);
  else if (input.deepFailed || input.llm.status === 'failed') add(cfg.messages.deepScanFailed, cfg.thresholds.suspicious);
  if (input.failed || input.deepFailed || input.llm.status === 'failed') {
    points = Math.max(points, cfg.thresholds.suspicious);
  }

  // 3. Thresholds
  const risk = points >= cfg.thresholds.phishing ? 'phishing' : points >= cfg.thresholds.suspicious ? 'suspicious' : 'safe';
  const out = reasons();
  if (out.length === 0) out.push(cfg.messages.noIssues);
  return { ...base, risk, score: points, meter: Math.min(100, points * cfg.meterMultiplier), reasons: out };
}
