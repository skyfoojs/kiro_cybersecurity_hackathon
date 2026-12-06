# Prompt: scaffold the QRSper repo (paste into Claude Code at the repo root)

> **Archived.** This one-off prompt created the initial skeleton and is kept for history only. It refers to `HANDOFF.md` and `CLAUDE.md` in the repo root; they are now `docs/HANDOFF.md` and `AGENTS.md`. For current setup see the root `README.md`.

> Put `HANDOFF.md` and `CLAUDE.md` in the empty repo root first, then paste everything below the line.

---

Read `HANDOFF.md` and `CLAUDE.md` first. Then scaffold the QRSper monorepo exactly as described there. Goal: **a running skeleton in under 30 minutes** that the team can fill in. Prefer working stubs over completeness. Follow every security invariant in `CLAUDE.md`.

## 1. Monorepo
- npm workspaces: `apps/*`, `packages/*`. Root `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `moduleResolution: Bundler`).
- Root scripts: `dev` (web + api together, e.g. with `concurrently`), `dev:web`, `dev:api`, `demo`, `typecheck` (all workspaces), `sandbox:build`.
- `.gitignore` (node_modules, .next, .env*, `apps/api/data/`, recordings). `.env.example` with every var from HANDOFF §12.
- Check current package versions with `npm view <pkg> version` instead of guessing.

## 2. `packages/shared` (`@safe-qr/shared`)
Export TS source directly (no build step). Using zod, define:
- `ScanRequest` `{ url: http(s) string ≤2048, deepScan?: boolean = true }`, and `ScanResponse`.
- `Risk`, `RuleResult`, `SourceResult` (status: malicious | suspicious | clean | unknown), `Hop`, `Verdict` (includes `mode: 'deep' | 'quick'`).
- `LlmExtract` schema (fields from HANDOFF §7.3; **no risk field**).
- `WsEvent` union (`hop`, `rule`, `source`, `frame`, `thought`, `notice`, `verdict`, `error`) and `WsInput` (`tap`, `scroll`, bounded to a 390×844 viewport).
- `Settings` schema + `DEFAULT_SETTINGS` (`deepScan: true`, `language: 'en'`, `interactive: false`).
- Config schemas: `RuleDef`, `RulesConfig`, `Brand`, `BrandsConfig`, `Blocklist`, `ScoringConfig` (shapes from HANDOFF §5).

## 3. `apps/web` (Next.js, App Router, TypeScript, Tailwind v4)
- `transpilePackages: ['@safe-qr/shared']`. Security headers in `next.config.ts` (frame DENY, nosniff, no-referrer, `camera=(self)`).
- `lib/settings.ts`: `loadSettings()` / `saveSettings()` for localStorage key `safeqr:settings`, zod-validated, try/catch, falls back to defaults. `hooks/useSettings.ts` wraps it (SSR-safe: read in `useEffect`).
- `lib/qr.ts`: `decodeImageData()` (native `BarcodeDetector`, fallback `jsqr`) and `classifyQr(raw)` → `url` | `non-url` with a reason (WIFI, sms, tel, intent/market, plain text). **Never navigate to the result.**
- `lib/api.ts`: `startScan(url, deepScan)`; base URLs from `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL`.
- `hooks/useScanStream.ts`: opens `WS /stream?session=`, parses `WsEvent`s into state (hops, rules, sources, thoughts, notices, verdict, error), exposes `send(WsInput)`, and passes frames to a callback (not React state).
- **Layout: the app is ALWAYS a mobile app, even on a laptop** (HANDOFF §2):
  - `AppShell` in `app/layout.tsx` wraps everything. Outer `<body>`: full-screen dark background (`bg-neutral-900`), which forms the **bars on both sides** on desktop. Inner column: `relative mx-auto w-full max-w-[430px] min-h-dvh` with the app background, `overflow-hidden`, plus a subtle shadow/ring on screens wider than 430px. Optionally a small, non-interactive QRSper wordmark in the side bars on wide screens only.
  - Inside the shell: a sticky top app bar (logo + ⚙️), scrollable `<main>`, and a sticky `BottomNav` (Scan · History · Settings), padded with `env(safe-area-inset-*)`.
  - **Single-column, mobile-first only.** No `lg:`/`md:` layouts that widen the UI or add side panels. Bottom sheets, toasts and modals are positioned **inside the shell** (`absolute` within the shell, not `fixed` to the window), so they never spill into the side bars.
  - Add `viewport` metadata (`width=device-width, initial-scale=1, viewport-fit=cover`) and a `manifest.json` so it can be added to a phone's home screen.
- Components:
  - `Scanner`: camera (`facingMode: environment`) in a square viewfinder card + image upload + paste-a-link fallback.
  - `SandboxScreen`: a screen **inside** the app (no second phone bezel). Rounded card, full shell width, `<canvas width=390 height=844>` at `aspect-ratio: 390/844` drawing base64 JPEGs, top bar "🔒 Sandboxed · {domain}". Taps/scroll mapped to remote coordinates, enabled only when interactive is allowed.
  - `VerdictCard`: risk colours, meter, plain-text reasons, a "⚡ Quick check" badge when `mode === 'quick'`, and "Open for real" only when risk is `safe`.
  - `RedirectMap`, `EventFeed` (rules / sources / agent thoughts).
  - `SettingsSheet`: a bottom sheet inside the shell with toggles for Deep Scan, Language (EN/BM), Interactive.
  - `ScanView`: stacked vertically: `VerdictCard` (or a "Inspecting…" skeleton) → `SandboxScreen` (only when deep scan is active) → `RedirectMap` → `EventFeed`.
  - `BottomNav`: Scan · History (placeholder: hostnames only, from localStorage) · Settings.
- `app/page.tsx`: state machine `scan → warn | live | cached`, reading `deepScan` from settings when starting a scan.

## 4. `apps/api` (Node + TypeScript + Express + ws, run with `tsx watch`)
- `config/rules.json`: entries for every rule in HANDOFF §7.1 with `enabled`, `phase`, `weight`, `params`, `label {en,bm}` and `detailTemplate {en,bm}`. Put high-abuse TLDs, shortener domains and the injection regex patterns in `params`.
- `config/brands.json`: Bank Kenari only (`officialDomains: ["bankkenari.test", "localhost:5001"]`).
- `config/blocklist.json`: `{ "block": ["bankkenari-secure-verify.test"], "allow": [] }`.
- `config/scoring.json`: the example from HANDOFF §5.
- `src/config.ts`: load and zod-validate all config at startup. Fail on invalid config, or on a rule id with no handler.
- `src/rules/`:
  - a registry keyed by id, plus handler files
  - **Fully implement:** R-SCHEME, R-IP, R-TLD, R-PUNY, R-LOOK (Levenshtein vs brands), R-HOPS
  - **Stub (return `hit:false` with a TODO):** R-AGE, R-TLS and all R2 rules
- `src/sources/`: `blocklist.ts` fully implemented; `virustotal.ts`, `gsb.ts`, `urlhaus.ts` as stubs that return `unknown` when their key is missing. `index.ts` runs them all with `Promise.allSettled` + timeout.
- `src/security/`:
  - `ssrf.ts`: resolve DNS, block private, loopback, link-local and metadata ranges for IPv4 + IPv6, and honour `DEMO_ALLOW_HOSTS`
  - `sessions.ts`: in-memory map; random 24-byte base64url ids, bound to the requester's IP, 60s TTL
  - `rateLimit.ts`: 5 requests/min/IP
- `src/redirects.ts`: manually follow HTTP redirects (max 10, SSRF check each hop), emitting `hop` events.
- `src/sandbox/`: `pool.ts` (dockerode, hardened options from HANDOFF §7.3) and `stream.ts` (CDP screencast). **Stubs are fine for now**: `isAvailable()` returns false unless the image exists.
- `src/llm/extract.ts`: Anthropic SDK call that forces the `LlmExtract` tool schema, wraps page text in `<untrusted_page>`, and validates with zod. Stub if `ANTHROPIC_API_KEY` is missing.
- `src/scoring.ts`: implement exactly as in HANDOFF §8 using `scoring.json`.
- `src/pipeline.ts`: R1 ∥ S always; sandbox → R2 → LLM only when `deepScan && sandbox.isAvailable()` (otherwise send a `notice` and use `mode: 'quick'`); stream everything; send the final `verdict`.
- `src/server.ts`:
  - `POST /scan` (zod, rate-limit, `MAX_ACTIVE_SCANS`, in-memory verdict cache, generic error messages)
  - `GET /health`
  - WS `/stream` (session + IP check)
  - CORS limited to `WEB_ORIGIN`

## 5. Other
- `sandbox/Dockerfile`: `FROM mcr.microsoft.com/playwright:<version matching package.json>`, `USER pwuser`, plus a placeholder `browser-server.ts`.
- `docker-compose.yml`: api (only it gets `docker.sock`), sandbox image build, demo site; `sandbox-net` network.
- Leave `demo/sus-demo-site` as is (already built).

## Done when
1. `npm install && npm run typecheck` passes.
2. `npm run dev` starts web on :3000 and api on :4000; `GET /health` shows `rulesLoaded > 0`.
3. With `npm run demo` running and `DEMO_ALLOW_HOSTS` set, pasting `http://localhost:5002/s/kenari-parking` into the web app shows streamed hops, rule hits and a blocklist hit, then a quick-mode verdict of at least ⚠️ suspicious.
4. Toggling Deep Scan in Settings persists across reloads and changes the `deepScan` value sent to `/scan`.
5. On a 1440px-wide laptop window the app is a centred ~430px column with dark bars on both sides; at 390px wide it fills the screen with no bars. The settings sheet stays inside the column.

Finish with a short summary of what's implemented vs stubbed, and a TODO list in the order of the HANDOFF §13 plan.
