import { z } from 'zod';

const optionalKey = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const Env = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
  MAX_ACTIVE_SCANS: z.coerce.number().int().positive().default(5),
  SCAN_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  SOURCE_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  DEMO_ALLOW_HOSTS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  ANTHROPIC_API_KEY: optionalKey,
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-5'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  /** Max tool steps in the optional Inspector agent loop (the final report is extra). */
  LLM_AGENT_MAX_STEPS: z.coerce.number().int().min(0).max(8).default(4),
  // Validator: ANY OpenAI-compatible chat-completions endpoint, deliberately NOT Claude. Unset = no review.
  VALIDATOR_API_KEY: optionalKey,
  VALIDATOR_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  VALIDATOR_MODEL: z.string().default('gpt-4o-mini'),
  VALIDATOR_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  VIRUSTOTAL_API_KEY: optionalKey,
  GSB_API_KEY: optionalKey,
  URLSCAN_API_KEY: optionalKey,
});

export const env = Env.parse(process.env);

if (env.DEMO_ALLOW_HOSTS.length > 0) {
  console.warn(`[env] DEMO_ALLOW_HOSTS is set (${env.DEMO_ALLOW_HOSTS.join(', ')}). SSRF guard bypassed for these hosts. DEV ONLY.`);
}
