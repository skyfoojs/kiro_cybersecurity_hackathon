import { z } from 'zod';

const optionalKey = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const Env = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  /** Comma-separated exact origins allowed for CORS and the WS Origin check, e.g. "http://localhost:3000,https://app.vercel.app". */
  WEB_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .transform((v) => v.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean))
    .pipe(
      z
        .array(z.string().url().refine((o) => new URL(o).origin === o, 'must be a bare origin like https://example.com (no path)'))
        .min(1),
    ),
  MAX_ACTIVE_SCANS: z.coerce.number().int().positive().default(5),
  /** Whole scan incl. the deep scan's LLM agent loop. */
  SCAN_TIMEOUT_MS: z.coerce.number().int().positive().default(90_000),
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
  /** Anthropic-compatible gateway, e.g. https://llm.grafilab.ai (no /v1; the SDK appends /v1/messages). */
  ANTHROPIC_BASE_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim().replace(/\/+$/, '').replace(/\/v1$/, '') : undefined))
    .pipe(z.string().url().optional()),
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-5'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  /** Max tool steps in the optional Inspector agent loop (the final report is extra). */
  LLM_AGENT_MAX_STEPS: z.coerce.number().int().min(0).max(8).default(4),
  // Validator: ANY OpenAI-compatible chat-completions endpoint, deliberately NOT Claude. Unset = no review.
  VALIDATOR_API_KEY: optionalKey,
  VALIDATOR_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  VALIDATOR_MODEL: z.string().default('gpt-4o-mini'),
  VALIDATOR_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  /** Reasoning models spend part of this on hidden thinking; too low = empty reply (scored as no review). */
  VALIDATOR_MAX_TOKENS: z.coerce.number().int().min(100).max(8_000).default(1_500),
  VIRUSTOTAL_API_KEY: optionalKey,
  /**
   * Submit URLs VirusTotal has never seen (Scan URL API). Submissions are visible to VirusTotal's users.
   * off = lookup only · no-query = submit without ?query and #fragment (default; where tokens live) · full = as-is.
   */
  VIRUSTOTAL_SUBMIT: z.enum(['off', 'no-query', 'full']).default('no-query'),
  /** How long to wait for a submitted URL's analysis (VirusTotal usually needs 15-30 s). */
  VIRUSTOTAL_WAIT_MS: z.coerce.number().int().min(5_000).max(60_000).default(25_000),
  GSB_API_KEY: optionalKey,
  /** abuse.ch Auth-Key (https://auth.abuse.ch/), used by URLhaus. */
  URLHAUS_API_KEY: optionalKey,
  /** urlscan.io (optional source, not implemented yet). */
  URLSCAN_API_KEY: optionalKey,
  // Vercel Sandbox. Either an OIDC token (`vercel env pull`, or automatic on Vercel)
  // or an access token + team + project. API process only, never passed into a sandbox.
  VERCEL_OIDC_TOKEN: optionalKey,
  VERCEL_TOKEN: optionalKey,
  VERCEL_TEAM_ID: optionalKey,
  VERCEL_PROJECT_ID: optionalKey,
  /** VCR image reference printed by `npm run sandbox:push`, e.g. safeqr-sandbox:<git-sha>. Unset = no deep scan. */
  SANDBOX_IMAGE: optionalKey,
  /** Optional Vercel region for sandboxes, e.g. `sin1`. Defaults to the project setting. */
  SANDBOX_REGION: optionalKey,
});

export const env = Env.parse(process.env);

if (env.DEMO_ALLOW_HOSTS.length > 0) {
  console.warn(`[env] DEMO_ALLOW_HOSTS is set (${env.DEMO_ALLOW_HOSTS.join(', ')}). SSRF guard bypassed for these hosts. DEV ONLY.`);
}
