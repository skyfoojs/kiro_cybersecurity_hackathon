import type { RuleDef, RuleResult } from '@safe-qr/shared';
import type { RuleContext, RuleHandler } from './types';
import { R_SCHEME } from './R-SCHEME';
import { R_PRIV } from './R-PRIV';
import { R_IP } from './R-IP';
import { R_PUNY } from './R-PUNY';
import { R_LOOK } from './R-LOOK';
import { R_TLD } from './R-TLD';
import { R_AGE } from './R-AGE';
import { R_TLS } from './R-TLS';
import { R_FREEHOST } from './R-FREEHOST';
import { R_CERTMISMATCH } from './R-CERTMISMATCH';
import { R_HOPS } from './R-HOPS';
import { R_JSREDIR } from './R-JSREDIR';
import { R_CREDS } from './R-CREDS';
import { R_POST } from './R-POST';
import { R_HIDDEN } from './R-HIDDEN';
import { R_INJECT } from './R-INJECT';
import { R_ANTIDBG } from './R-ANTIDBG';
import { R_DL } from './R-DL';

/** Registry keyed by rule id. Every id in config/rules.json must be here. */
export const ruleHandlers: Readonly<Record<string, RuleHandler>> = {
  'R-SCHEME': R_SCHEME,
  'R-PRIV': R_PRIV,
  'R-IP': R_IP,
  'R-PUNY': R_PUNY,
  'R-LOOK': R_LOOK,
  'R-TLD': R_TLD,
  'R-AGE': R_AGE,
  'R-FREEHOST': R_FREEHOST,
  'R-TLS': R_TLS,
  'R-CERTMISMATCH': R_CERTMISMATCH,
  'R-HOPS': R_HOPS,
  'R-JSREDIR': R_JSREDIR,
  'R-CREDS': R_CREDS,
  'R-POST': R_POST,
  'R-HIDDEN': R_HIDDEN,
  'R-INJECT': R_INJECT,
  'R-ANTIDBG': R_ANTIDBG,
  'R-DL': R_DL,
};

/** The hop-by-hop gate. If either hits, the scan stops: nothing else runs. */
export const GATE_RULE_IDS: readonly string[] = ['R-SCHEME', 'R-PRIV'];

/**
 * Run all enabled rules of one phase in parallel, calling onResult as each finishes.
 * A crashing rule counts as "no hit" (adds nothing, never lowers the score) and is logged.
 */
export async function runRules(
  phase: 'R1' | 'R2',
  defs: readonly RuleDef[],
  ctx: RuleContext,
  onResult: (r: RuleResult) => void,
): Promise<RuleResult[]> {
  const results: RuleResult[] = [];
  await Promise.allSettled(
    defs
      .filter((d) => d.phase === phase)
      .map(async (def) => {
        try {
          const r = await ruleHandlers[def.id]!.run(ctx, def);
          results.push(r);
          onResult(r);
        } catch (err) {
          console.error(`[rules] ${def.id} failed:`, (err as Error).message);
        }
      }),
  );
  return results;
}
