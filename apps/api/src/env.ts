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
  /** Anthropic-compatible gateway, e.g. https://llm.grafilab.ai (no /v1; the SDK appends /v1/messages). */
  ANTHROPIC_BASE_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim().replace(/\/+$/, '').replace(/\/v1$/, '') : undefined))
    .pipe(z.string().url().optional()),
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-5'),
  VIRUSTOTAL_API_KEY: optionalKey,
  GSB_API_KEY: optionalKey,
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
