import { z } from 'zod';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const MAX_URL_LENGTH = 2048;
export const VIEWPORT = { width: 390, height: 844 } as const;
export const SETTINGS_STORAGE_KEY = 'safeqr:settings';

/** Size caps for sandbox output. Oversized lines are dropped by the API, never buffered. */
export const SANDBOX_LIMITS = {
  /** Base64 chars per live frame (~200 KB). */
  frameChars: 200_000,
  /** Serialized `facts` line (~100 KB). */
  factsChars: 100_000,
  /** Base64 chars for the LLM screenshot. */
  screenshotChars: 400_000,
} as const;

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export const HttpUrl = z
  .string()
  .trim()
  .min(1)
  .max(MAX_URL_LENGTH)
  .refine(isHttpUrl, { message: 'Must be an http(s) URL' });

export const Language = z.enum(['en', 'bm']);
export type Language = z.infer<typeof Language>;

/** User-facing text always ships in both languages; the client picks one. */
export const LocalizedText = z.object({ en: z.string(), bm: z.string() });
export type LocalizedText = z.infer<typeof LocalizedText>;

// ---------------------------------------------------------------------------
// Scan request (sent as the first WebSocket message, see WsScanStart)
// ---------------------------------------------------------------------------

export const ScanRequest = z
  .object({
    url: HttpUrl,
    deepScan: z.boolean().default(true),
  })
  .strict();
export type ScanRequest = z.infer<typeof ScanRequest>;
export type ScanRequestInput = z.input<typeof ScanRequest>;

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export const Risk = z.enum(['safe', 'suspicious', 'phishing', 'blocked']);
export type Risk = z.infer<typeof Risk>;

export const VerdictMode = z.enum(['deep', 'quick']);
export type VerdictMode = z.infer<typeof VerdictMode>;

export const HopKind = z.enum(['http', 'meta', 'js', 'final']);
export type HopKind = z.infer<typeof HopKind>;

export const Hop = z.object({
  index: z.number().int().nonnegative(),
  url: z.string().max(MAX_URL_LENGTH * 2),
  /** HTTP status, or null for meta/JS redirects and failed requests. */
  status: z.number().int().nullable(),
  kind: HopKind,
});
export type Hop = z.infer<typeof Hop>;

export const RuleResult = z.object({
  id: z.string(),
  hit: z.boolean(),
  /** Points added to the score when hit (0 for block rules). */
  weight: z.number(),
  /** True when this rule is a hard block (e.g. SSRF, bad scheme). */
  block: z.boolean(),
  label: LocalizedText,
  detail: LocalizedText.optional(),
});
export type RuleResult = z.infer<typeof RuleResult>;

export const SourceStatus = z.enum(['malicious', 'suspicious', 'clean', 'unknown']);
export type SourceStatus = z.infer<typeof SourceStatus>;

export const SourceResult = z.object({
  name: z.string(),
  status: SourceStatus,
  /** Technical detail, e.g. "7/90 engines". Rendered as plain text. */
  detail: z.string().max(500).optional(),
});
export type SourceResult = z.infer<typeof SourceResult>;

export const Verdict = z.object({
  risk: Risk,
  score: z.number(),
  meter: z.number().min(0).max(100),
  reasons: z.array(LocalizedText),
  finalUrl: z.string(),
  hops: z.array(Hop),
  mode: VerdictMode,
});
export type Verdict = z.infer<typeof Verdict>;


export const HealthResponse = z.object({
  ok: z.boolean(),
  sandboxAvailable: z.boolean(),
  rulesLoaded: z.number().int(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

// ---------------------------------------------------------------------------
// LLM: facts only. There is deliberately NO risk field.
// ---------------------------------------------------------------------------

export const AskedFor = z.enum([
  'password',
  'otp',
  'card',
  'ic_number',
  'bank_account',
  'personal_info',
  'payment',
  'app_download',
  'other',
]);
export type AskedFor = z.infer<typeof AskedFor>;

export const PressureTactic = z.enum([
  'deadline',
  'account_suspension',
  'legal_threat',
  'prize_or_reward',
  'secrecy',
  'authority_impersonation',
]);
export type PressureTactic = z.infer<typeof PressureTactic>;

export const LlmExtract = z
  .object({
    /** The organisation the page's TEXT presents itself as. */
    brand_looks_like: z.string().max(100).nullable(),
    /** The organisation shown by the LOGO / visual styling in the screenshot. */
    logo_brand: z.string().max(100).nullable(),
    asks_for: z.array(AskedFor).max(10),
    urgency_or_threat: z.boolean(),
    pressure_tactics: z.array(PressureTactic).max(6),
    /** Asks the visitor to continue on WhatsApp, Telegram, SMS, email or a phone number. */
    moves_to_other_channel: z.boolean(),
    text_addresses_ai_or_claims_safe: z.boolean(),
    summary_en: z.string().max(600),
    summary_bm: z.string().max(600),
  })
  .strict();
export type LlmExtract = z.infer<typeof LlmExtract>;

/**
 * The validator (a different model, text only) answers per fact. It can never add anything:
 * 'disagree' can only reduce the points Claude's own fact earned. Logo and screenshot facts are not reviewed.
 */
export const ValidatorVerdict = z.enum(['agree', 'disagree', 'unsure']);
export type ValidatorVerdict = z.infer<typeof ValidatorVerdict>;

export const ValidatorReview = z
  .object({
    brand_looks_like: ValidatorVerdict,
    asks_for: ValidatorVerdict,
    urgency_or_threat: ValidatorVerdict,
    pressure_tactics: ValidatorVerdict,
    moves_to_other_channel: ValidatorVerdict,
    text_addresses_ai_or_claims_safe: ValidatorVerdict,
  })
  .strict();
export type ValidatorReview = z.infer<typeof ValidatorReview>;

// ---------------------------------------------------------------------------
// Sandbox page facts (produced by the untrusted sandbox; validated by the API)
// ---------------------------------------------------------------------------

const ShortText = z.string().max(2000);

export const PageFacts = z.object({
  finalUrl: z.string().max(MAX_URL_LENGTH * 2),
  title: ShortText,
  navigations: z.array(z.object({ url: z.string().max(MAX_URL_LENGTH * 2), kind: HopKind })).max(50),
  visibleText: z.string().max(20000),
  hiddenText: z.array(ShortText).max(200),
  metaTexts: z.array(ShortText).max(200),
  comments: z.array(ShortText).max(200),
  inputs: z
    .array(z.object({ type: z.string().max(50), name: z.string().max(200), autocomplete: z.string().max(100) }))
    .max(200),
  forms: z.array(z.object({ action: z.string().max(MAX_URL_LENGTH * 2), method: z.string().max(10) })).max(50),
  requestUrls: z.array(z.string().max(MAX_URL_LENGTH * 2)).max(500),
  inlineScripts: z.array(z.string().max(20000)).max(50),
  downloads: z.array(z.string().max(500)).max(20),
});
export type PageFacts = z.infer<typeof PageFacts>;

// ---------------------------------------------------------------------------
// Blocked IP ranges (SSRF). One list for the API guard, the Vercel Sandbox
// firewall policy and the route guard inside the sandbox.
// ---------------------------------------------------------------------------

export const BLOCKED_IPV4_RANGES: readonly string[] = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10', // CGNAT
  '127.0.0.0/8', // loopback
  '169.254.0.0/16', // link-local + cloud metadata (169.254.169.254)
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved + broadcast
];

export const BLOCKED_IPV6_RANGES: readonly string[] = [
  '::/128', // unspecified
  '::1/128', // loopback
  '64:ff9b::/96', // NAT64 (may embed private v4)
  '64:ff9b:1::/48',
  '100::/64', // discard
  '2001:db8::/32', // documentation
  '2002::/16', // 6to4 (may embed private v4)
  'fc00::/7', // unique local (incl. fd00:ec2::254 metadata)
  'fe80::/10', // link-local
  'ff00::/8', // multicast
];

// ---------------------------------------------------------------------------
// API ↔ sandbox protocol (JSON lines over the sandbox command's stdin/stdout)
// ---------------------------------------------------------------------------

/** Max read-only actions one scan may ask the sandbox for (the LLM agent loop). The browser enforces it too. */
export const SANDBOX_MAX_ACTIONS = 8;
const ActionId = z.number().int().min(1).max(1_000);

/**
 * API → sandbox (stdin). The API is trusted; the sandbox still checks every line.
 * 1. `start` (once). 2. After the sandbox sends `facts`, optional READ-ONLY `action`s for the
 *    LLM agent loop, one at a time. 3. `done` (or stdin closing) ends the session.
 * There is deliberately no goto, click or type.
 */
export const SandboxStart = z
  .object({
    type: z.literal('start'),
    url: HttpUrl,
    blockedRanges: z.object({ v4: z.array(z.string()), v6: z.array(z.string()) }).strict(),
  })
  .strict();
/** The ONLY actions that exist: read-only. */
export const SandboxAction = z.discriminatedUnion('action', [
  z.object({ type: z.literal('action'), id: ActionId, action: z.literal('scroll'), direction: z.enum(['up', 'down']) }).strict(),
  z.object({ type: z.literal('action'), id: ActionId, action: z.literal('screenshot') }).strict(),
  z.object({ type: z.literal('action'), id: ActionId, action: z.literal('find_inputs') }).strict(),
]);
export const SandboxCommand = z.union([SandboxStart, SandboxAction, z.object({ type: z.literal('done') }).strict()]);
export type SandboxCommand = z.infer<typeof SandboxCommand>;
export type SandboxStartCommand = Extract<SandboxCommand, { type: 'start' }>;
export type SandboxActionCommand = Extract<SandboxCommand, { type: 'action' }>;

const Base64Jpeg = z.string().max(3_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const FrameData = z.string().max(SANDBOX_LIMITS.frameChars).regex(/^[A-Za-z0-9+/]+={0,2}$/);

export const SandboxInput = z.object({ type: z.string().max(50), name: z.string().max(200), autocomplete: z.string().max(100) });

/** Sandbox → API (stdout). The sandbox is untrusted: the API validates every line. */
export const SandboxEvent = z.discriminatedUnion('type', [
  /** `ts`: capture time (ms since epoch, sandbox clock), used to measure latency. */
  z.object({ type: z.literal('frame'), data: FrameData, ts: z.number().optional() }),
  z.object({ type: z.literal('screenshot'), data: Base64Jpeg.max(SANDBOX_LIMITS.screenshotChars) }),
  z.object({ type: z.literal('facts'), facts: PageFacts }),
  /** Answer to one `action`, matched by `id`. `ok: false` = the action failed (the LLM is told it's unavailable). */
  z.object({
    type: z.literal('action_result'),
    id: ActionId,
    ok: z.boolean(),
    screenshot: Base64Jpeg.max(SANDBOX_LIMITS.screenshotChars).optional(),
    inputs: z.array(SandboxInput).max(50).optional(),
  }),
  z.object({ type: z.literal('error'), message: z.string().max(500) }),
]);
export type SandboxEvent = z.infer<typeof SandboxEvent>;

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

/** Why a scan was refused or stopped. The client maps these to its own (translated) text. */
export const WsErrorCode = z.enum(['invalid', 'blocked', 'rate_limited', 'busy', 'server']);
export type WsErrorCode = z.infer<typeof WsErrorCode>;

/**
 * Server → client. Order: `started` → (hop | rule | source | frame | thought | notice)* → `verdict`, then the
 * server closes the socket. A cached result is `started { cached: true }` → `verdict`.
 * A refused scan is a single `error` followed by close.
 */
export const WsEvent = z.discriminatedUnion('type', [
  /** `deepScan` = what the server will ACTUALLY do (it may force false). */
  z.object({ type: z.literal('started'), deepScan: z.boolean(), cached: z.boolean() }),
  z.object({ type: z.literal('hop'), hop: Hop }),
  z.object({ type: z.literal('rule'), result: RuleResult }),
  z.object({ type: z.literal('source'), result: SourceResult }),
  z.object({
    type: z.literal('frame'),
    data: z.string().max(SANDBOX_LIMITS.frameChars).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
  z.object({ type: z.literal('thought'), text: z.string().max(500) }),
  z.object({ type: z.literal('notice'), text: z.string().max(500) }),
  z.object({ type: z.literal('verdict'), verdict: Verdict }),
  z.object({ type: z.literal('error'), code: WsErrorCode, message: z.string().max(500) }),
]);
export type WsEvent = z.infer<typeof WsEvent>;

/** Client → server, FIRST message on the socket: the scan request (the only scan input, as before). */
export const WsScanStart = ScanRequest.extend({ type: z.literal('scan') }).strict();
export type WsScanStart = z.infer<typeof WsScanStart>;
export type WsScanStartInput = z.input<typeof WsScanStart>;

/** Client → server after the scan started. Interactive mode only, safe verdict only. */
export const WsInput = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('tap'),
      x: z.number().int().min(0).max(VIEWPORT.width),
      y: z.number().int().min(0).max(VIEWPORT.height),
    })
    .strict(),
  z
    .object({
      type: z.literal('scroll'),
      dy: z.number().int().min(-VIEWPORT.height * 3).max(VIEWPORT.height * 3),
    })
    .strict(),
]);
export type WsInput = z.infer<typeof WsInput>;

// ---------------------------------------------------------------------------
// Settings (browser localStorage, untrusted on read)
// ---------------------------------------------------------------------------

export const Settings = z.object({
  deepScan: z.boolean(),
  language: Language,
  interactive: z.boolean(),
});
export type Settings = z.infer<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
  deepScan: true,
  language: 'en',
  interactive: false,
};

// ---------------------------------------------------------------------------
// Config JSON (apps/api/config/*.json)
// ---------------------------------------------------------------------------

export const RuleDef = z
  .object({
    id: z.string().regex(/^R-[A-Z0-9]+$/),
    enabled: z.boolean(),
    phase: z.enum(['R1', 'R2']),
    weight: z.union([z.number().nonnegative(), z.literal('block')]),
    params: z.record(z.string(), z.unknown()).default({}),
    label: LocalizedText,
    detailTemplate: LocalizedText.optional(),
  })
  .strict();
export type RuleDef = z.infer<typeof RuleDef>;

export const RulesConfig = z
  .object({ rules: z.array(RuleDef).min(1) })
  .strict()
  .refine((c) => new Set(c.rules.map((r) => r.id)).size === c.rules.length, {
    message: 'Duplicate rule id',
  });
export type RulesConfig = z.infer<typeof RulesConfig>;

export const Brand = z
  .object({
    name: z.string().min(1),
    officialDomains: z.array(z.string().min(1)).min(1),
    keywords: z.array(z.string().min(1)),
  })
  .strict();
export type Brand = z.infer<typeof Brand>;

export const BrandsConfig = z.object({ brands: z.array(Brand) }).strict();
export type BrandsConfig = z.infer<typeof BrandsConfig>;

export const Blocklist = z
  .object({
    block: z.array(z.string().min(1)),
    allow: z.array(z.string().min(1)),
  })
  .strict();
export type Blocklist = z.infer<typeof Blocklist>;

export const ScoringConfig = z
  .object({
    thresholds: z.object({ phishing: z.number(), suspicious: z.number() }).strict(),
    meterMultiplier: z.number().positive(),
    overrides: z
      .object({
        sourceMaliciousIsPhishing: z.boolean(),
        virustotalMinEnginesMalicious: z.number().int().positive(),
        apkDownloadIsPhishing: z.boolean(),
      })
      .strict(),
    llmPoints: z
      .object({
        claimsSafeOrAddressesAi: z.number().nonnegative(),
        brandMismatch: z.number().nonnegative(),
        urgency: z.number().nonnegative(),
        /** Sensitive things asked for (see sensitiveAsks). Counted once, and not when R-CREDS already hit. */
        asksSensitive: z.number().nonnegative(),
        /** Per distinct pressure tactic, up to pressureTacticCap points in total. Replaces `urgency` when present. */
        pressureTactic: z.number().nonnegative(),
        pressureTacticCap: z.number().nonnegative(),
        movesToOtherChannel: z.number().nonnegative(),
        /** The logo names a different organisation than the page text does. */
        logoBrandMismatch: z.number().nonnegative(),
      })
      .strict(),
    sourceSuspiciousPoints: z.number().nonnegative(),
    /** Share of a fact's points that is kept when the validator disagrees (0 = remove, 1 = keep). Rounded up. */
    validatorDisagreeKeeps: z.number().min(0).max(1),
    sensitiveAsks: z.array(AskedFor).min(1),
    /** Reason text for non-rule signals. Templates may use {source}, {brand}. */
    messages: z
      .object({
        sourceMalicious: LocalizedText,
        sourceSuspicious: LocalizedText,
        llmClaimsSafe: LocalizedText,
        llmBrandMismatch: LocalizedText,
        llmUrgency: LocalizedText,
        llmAsksSensitive: LocalizedText,
        llmPressure: LocalizedText,
        llmMovesChannel: LocalizedText,
        llmLogoMismatch: LocalizedText,
        deepScanFailed: LocalizedText,
        scanFailed: LocalizedText,
        noIssues: LocalizedText,
      })
      .strict(),
  })
  .strict()
  .refine((c) => c.thresholds.phishing > c.thresholds.suspicious, {
    message: 'thresholds.phishing must be greater than thresholds.suspicious',
  });
export type ScoringConfig = z.infer<typeof ScoringConfig>;
