import type { Brand, Hop, LlmExtract, LocalizedText, RuleResult, ScoringConfig, SourceResult, Verdict, VerdictMode } from '@safe-qr/shared';
import { fillTemplate, hostMatchesAny, tryParseUrl } from './hosts';

export type LlmOutcome = { status: 'skipped' } | { status: 'failed' } | { status: 'ok'; data: LlmExtract };

export type ScoreInput = {
  rules: readonly RuleResult[];
  sources: readonly SourceResult[];
  llm: LlmOutcome;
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

/** HANDOFF §8: hard overrides, then weighted points. The LLM can only ADD points. */
export function score(input: ScoreInput, cfg: ScoringConfig, brands: readonly Brand[]): Verdict {
  const hits = input.rules.filter((r) => r.hit);
  const reasons: LocalizedText[] = hits.map(ruleReason);
  const base = { finalUrl: input.finalUrl, hops: input.hops, mode: input.mode };
  const malicious = input.sources.filter((s) => s.status === 'malicious');
  const suspicious = input.sources.filter((s) => s.status === 'suspicious');
  for (const s of malicious) reasons.push(fill(cfg.messages.sourceMalicious, { source: s.name }));
  for (const s of suspicious) reasons.push(fill(cfg.messages.sourceSuspicious, { source: s.name }));

  // 1. Hard overrides
  if (hits.some((r) => r.block)) return { ...base, risk: 'blocked', score: 0, meter: 100, reasons };
  const maxMeter = (risk: 'phishing', points: number): Verdict => ({ ...base, risk, score: points, meter: 100, reasons });

  // 2. Weighted points
  let points = hits.reduce((sum, r) => sum + r.weight, 0);
  if (suspicious.length > 0) points += cfg.sourceSuspiciousPoints;
  // Without the override, a malicious hit still counts at least as much as a suspicious one.
  if (malicious.length > 0 && !cfg.overrides.sourceMaliciousIsPhishing) points += cfg.sourceSuspiciousPoints;

  if (input.llm.status === 'ok') {
    const llm = input.llm.data;
    if (llm.text_addresses_ai_or_claims_safe) {
      points += cfg.llmPoints.claimsSafeOrAddressesAi;
      reasons.push(cfg.messages.llmClaimsSafe);
    }
    const mismatch = brandMismatch(llm.brand_looks_like, input.finalUrl, brands);
    if (mismatch) {
      points += cfg.llmPoints.brandMismatch;
      reasons.push(fill(cfg.messages.llmBrandMismatch, { brand: mismatch.name }));
    }
    if (llm.urgency_or_threat) {
      points += cfg.llmPoints.urgency;
      reasons.push(cfg.messages.llmUrgency);
    }
  }

  if (malicious.length > 0 && cfg.overrides.sourceMaliciousIsPhishing) return maxMeter('phishing', points);
  if (hits.some((r) => r.id === 'R-DL') && cfg.overrides.apkDownloadIsPhishing) return maxMeter('phishing', points);

  // Fail closed: anything that didn't finish can never end up "safe".
  if (input.failed) reasons.push(cfg.messages.scanFailed);
  else if (input.deepFailed || input.llm.status === 'failed') reasons.push(cfg.messages.deepScanFailed);
  if (input.failed || input.deepFailed || input.llm.status === 'failed') {
    points = Math.max(points, cfg.thresholds.suspicious);
  }

  // 3. Thresholds
  const risk = points >= cfg.thresholds.phishing ? 'phishing' : points >= cfg.thresholds.suspicious ? 'suspicious' : 'safe';
  if (reasons.length === 0) reasons.push(cfg.messages.noIssues);
  return { ...base, risk, score: points, meter: Math.min(100, points * cfg.meterMultiplier), reasons };
}
