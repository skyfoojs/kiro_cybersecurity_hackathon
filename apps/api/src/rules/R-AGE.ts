import { z } from 'zod';
import { ruleResult, type RuleHandler } from './types';

const Params = z.object({ maxAgeDays: z.number().int().positive() });

/**
 * R1: domain registered less than params.maxAgeDays ago.
 * TODO: RDAP lookup (https://rdap.org/domain/<name>) with a timeout; vars { days }. Lookup failure = no hit (unknown, never lowers the score).
 */
export const R_AGE: RuleHandler = {
  params: Params,
  async run(_ctx, def) {
    Params.parse(def.params);
    return ruleResult(def, false);
  },
};
