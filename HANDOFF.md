# HANDOFF: SafeQR ("scan first, open later")

> 7-hour cybersecurity hackathon project. This doc is the single source of truth for the team: what we're building, how the pieces fit together, and what to build in which order.
> **No database.** All configuration (rules, brands, blocklist, scoring) lives in **JSON files**. Runtime state is in memory. User settings are in **localStorage**.

---

## 1. The idea in one line

**We change *how people scan QR codes*.** Today: open the camera → scan → the phone opens the site instantly. Nobody copies the URL into VirusTotal first.
Our web app becomes the scanner: it **decodes the QR without opening it**, checks the URL with rules, threat-intel feeds and (optionally) a sandboxed AI browser, and shows the page **inside a sandboxed screen in the app**. The user's real device never touches the site.

### Why we're different from VirusTotal
| | VirusTotal / URL scanners | Us |
|---|---|---|
| Entry point | User must copy and paste a URL | **Scan the QR directly**, the same habit as the camera app |
| Target user | Security-aware people | Everyone: parking meters, restaurant menus, parcels, "e-invoice / HR" posters |
| Output | List of engine results | **One clear verdict + plain-language reasons (BM/EN)** + a live safe preview |
| Seeing the page | Screenshot, at best | **Live sandboxed browsing inside the app** (Remote Browser Isolation for normal people) |
| Uses VirusTotal? | It *is* VirusTotal | VirusTotal is **one of our inputs** |

**Pitch line:** *"Your phone never touches the site. Ours does, in a box that self-destructs."*

---

## 2. Layout: a mobile app, even on a laptop

The web app is **always rendered as a mobile app**. On a laptop or projector it shows as a **phone-width column in the centre with bars on both sides**, so it looks like a real phone app during the demo.

```
┌──────────────────────────── laptop screen ────────────────────────────┐
│░░░░░░░░░░░░░░░░░│                                │░░░░░░░░░░░░░░░░░░░│
│░░ side bar ░░░░░│        SafeQR app shell        │░░░░ side bar ░░░░░│
│░░ (dark bg)  ░░░│   max-width 430px, full height │░░ (dark bg)  ░░░░░│
│░░░░░░░░░░░░░░░░░│  header · content · bottom nav │░░░░░░░░░░░░░░░░░░░│
└──────────────────────────────────────────────────────────────────────┘
On a real phone (≤ 430px): the shell fills the screen and the bars disappear.
```

- `AppShell` component wraps every page: `min-h-dvh` dark/branded background (the "bars"), with a centred column `w-full max-w-[430px] min-h-dvh` and a subtle shadow/border on desktop.
- Inside the shell: a top app bar (logo + ⚙️ settings), scrollable content, and an optional bottom nav (Scan · History · Settings). The settings sheet slides up from the bottom, **inside the shell**.
- **Everything is single-column and mobile-first.** No desktop side panels; on laptop the layout is identical to a phone.
- The **sandbox view is a screen inside the app**, not a second phone bezel: a rounded card holding the `<canvas>` at a 390:844 aspect ratio, full shell width, with a "🔒 Sandboxed · {domain}" bar. The redirect map, event feed and verdict stack **below** it (or in a bottom sheet over it).
- Use `100dvh` and `env(safe-area-inset-*)` padding, so it also looks right as a home-screen web app on a real phone.
- Side bars stay plain (dark background + small SafeQR wordmark at most). Nothing interactive goes there.

---

## 3. User flow

1. User opens the web app (it looks like a phone app on both phone and laptop) and taps **Scan**. The browser camera or an image upload decodes the QR **client-side**.
2. QR contents are a plain string. If it's not `http(s)` (`WIFI:`, `sms:`, `tel:`, `intent://`), show a warning and **stop**.
3. The app reads the **Deep Scan** setting from localStorage and calls `POST /scan { url, deepScan }`. It gets back a `sessionId` and opens a WebSocket.
4. **Deep Scan ON (default):** the sandbox screen (inside the app) shows the URL being browsed live, with the agent's "thoughts" and the redirect map stacked below.
   **Deep Scan OFF:** no sandbox screen; only the quick checks run (R1 rules + S sources). The verdict card shows a "⚡ Quick check: deep scan off" badge.
5. Results stream in as each check finishes.
6. Final **verdict card**: ✅ Safe / ⚠️ Suspicious / 🚨 Phishing, plus reasons. "Open for real" only appears when the verdict is green.

---

## 4. Architecture

```
            ┌──────────────── Frontend (Next.js, phone + PC) ────────────────┐
            │ Mobile app shell · QR decode · Settings (localStorage) · Sandbox │
            │ POST /scan {url, deepScan} → WS stream → verdict               │
            └───────────────────────────────┬────────────────────────────────┘
                                            │
                   ┌──────────────── API / Orchestrator (Node, TS) ────────────────┐
                   │ validate · rate-limit · sessions · in-memory cache · scoring   │
                   │ loads config/*.json at startup (validated with zod)            │
                   └──────┬────────────────────┬─────────────────────┬──────────────┘
                          │ (parallel)         │ (parallel)          │ (only if deepScan)
               ┌──────────▼───────┐  ┌─────────▼────────┐  ┌─────────▼──────────────────┐
               │ R: Rules engine  │  │ S: Threat intel  │  │ Sandbox + LLM              │
               │ rules.json       │  │ VirusTotal, GSB, │  │ Vercel Sandbox microVM     │
               │ brands.json      │  │ URLhaus, urlscan,│  │ (Playwright) + Claude      │
               │ R1 (URL/network) │  │ blocklist.json   │  │ R2 page facts + AI extract │
               └──────────┬───────┘  └─────────┬────────┘  └─────────┬──────────────────┘
                          └────────────────────┴─────────────────────┘
                                               ▼
                               scoring.json → final verdict
```

### Mapping to the whiteboard sketch
- **R (red)** = rules, defined in `config/rules.json`. They run first and output facts that also tell the LLM stage what's **already covered**, so nothing gets tested twice.
- **S (blue)** = third-party sources of known-bad URLs (plus our local `blocklist.json`), running in parallel in the background.
- **LLM (green, right)** = sandbox + LLM. It only checks what R can't (brand impersonation, scam wording, behaviour after redirects). It can be **switched off** by the user.
- **a + b … = c** = combine everything into one final score using `config/scoring.json` (see §7; we're **not** using a plain average).

---

## 5. Storage: JSON, no database

| What | Where | Notes |
|---|---|---|
| Rule definitions (id, phase, weight, params, text) | `apps/api/config/rules.json` | **Data only.** The logic lives in `src/rules/<id>.ts`, keyed by rule id |
| Brand list (name, official domains, keywords) | `apps/api/config/brands.json` | Used by the lookalike rule + the LLM brand check |
| Local blocklist / allowlist | `apps/api/config/blocklist.json` | Instant S-source; demo domains go here so the demo works offline |
| Scoring thresholds + overrides | `apps/api/config/scoring.json` | Tune without touching code |
| High-abuse TLDs, shortener domains | inside `rules.json` → rule `params` | |
| Verdict cache | **In-memory** `Map` (TTL ~1h) | Lost on restart. That's fine |
| Sessions | **In-memory** `Map` | 60s lifetime |
| Scan log (optional) | `apps/api/data/scans.jsonl` (append-only) | For a "threats caught today" stat; gitignored |
| User settings | **Browser localStorage** | See §6 |

Loading rules:
- All config JSON is **validated with zod at startup**. If it's invalid, the server refuses to start; fail loudly.
- A rule with `"enabled": false` is skipped.
- A rule id in JSON with no matching `.ts` handler is a startup error.
- Config files are **read-only at runtime**; the API never writes to them.

### Example `rules.json` entry
```json
{
  "id": "R-AGE",
  "enabled": true,
  "phase": "R1",
  "weight": 2,
  "params": { "maxAgeDays": 30 },
  "label": { "en": "Domain is very new", "bm": "Domain baru didaftarkan" },
  "detailTemplate": { "en": "Domain is {days} days old", "bm": "Domain berusia {days} hari" }
}
```

### Example `brands.json` entry
```json
{ "name": "Bank Kenari", "officialDomains": ["bankkenari.test"], "keywords": ["kenari", "bank kenari"] }
```

### Example `scoring.json`
```json
{
  "thresholds": { "phishing": 6, "suspicious": 3 },
  "meterMultiplier": 8,
  "overrides": {
    "sourceMaliciousIsPhishing": true,
    "virustotalMinEnginesMalicious": 3,
    "apkDownloadIsPhishing": true
  },
  "llmPoints": { "claimsSafeOrAddressesAi": 3, "brandMismatch": 4, "urgency": 1 },
  "sourceSuspiciousPoints": 2
}
```

---

## 6. Settings (localStorage)

Stored under the key `safeqr:settings`, validated with zod on read. Bad or missing data falls back to the defaults.

```ts
type Settings = {
  deepScan: boolean;        // default true: AI sandbox + live sandbox screen
  language: 'en' | 'bm';    // default 'en': verdict reasons language
  interactive: boolean;     // default false: allow taps/scroll in the sandbox screen (only when verdict is safe)
};
```

- UI: a ⚙️ **Settings** sheet with toggles. Changes apply to the **next** scan.
- The client sends `deepScan` with each `/scan` request. **The server decides**: it forces `deepScan=false` when Vercel Sandbox is unavailable (no credentials configured), and tells the client via a WS `notice` event.
- `deepScan` only **reduces** what runs. It never changes how the remaining results are scored.
- **Deep Scan OFF consequences:** R2 rules (page facts) and the LLM don't run, so their signals are "unknown", not "safe". The verdict shows the "⚡ Quick check" badge and the text *"Turn on Deep Scan for a full check."*
- Nothing sensitive goes in localStorage: no API keys, no scan history with full URLs (an optional history may keep hostnames only).
- Wrap localStorage reads and writes in try/catch (private mode or an embedded browser can throw).

---

## 7. Components

### 7.1 R: Rules engine (fast, deterministic, can't be fooled by page text)

Two phases:
- **R1 pre-fetch:** runs on the URL and network only. **Always runs.**
- **R2 page-facts:** needs the rendered page, so it **only runs with Deep Scan**. The rule logic is in code, not in the LLM; the sandbox only supplies the raw page data.

| ID | Rule | Phase | How | Default weight |
|---|---|---|---|---|
| R-SCHEME | Non-http(s) or `data:`/`javascript:` | R1 | URL parse | block |
| R-PRIV | Resolves to a private/internal IP (SSRF) | R1 | DNS lookup at **every hop** | block |
| R-IP | Raw IP instead of a domain name | R1 | regex | +2 |
| R-PUNY | Punycode / mixed-script lookalike characters | R1 | `punycode` decode | +3 |
| R-LOOK | Lookalike of a brand in `brands.json` | R1 | confusables + Levenshtein | +3 |
| R-TLD | High-abuse TLD (list in params) | R1 | list | +1 |
| R-AGE | Domain age < `maxAgeDays` | R1 | RDAP | +2 |
| R-TLS | No TLS / self-signed / cert issued < 7 days ago | R1 | `tls.connect` → cert | +1–2 |
| R-HOPS | More than 3 redirects, or uses shorteners | R1 | HTTP chain (manual follow, max 10) | +1–2 |
| R-JSREDIR | Meta-refresh or JS redirect in the chain | R2 | Playwright navigation log | +2 |
| R-CREDS | Password / OTP / card input on an unverified domain | R2 | DOM query | +3 |
| R-POST | Form posts to a different domain or a Telegram/Discord webhook | R2 | form `action` + network log | +3 |
| R-HIDDEN | Hidden text (`display:none`, off-screen, tiny, same colour as background) | R2 | computed-style scan | +2 |
| R-INJECT | Text aimed at AI scanners / "this site is safe" claims | R2 | regex patterns in params, run on text, title, meta, alt, aria, comments | +3 |
| R-ANTIDBG | Blocks right-click or DevTools, obfuscated `atob`/`eval` | R2 | script inspection | +1 |
| R-DL | Triggers a file download (`.apk`, `.exe`) | R2 | Playwright download event (blocked) | +4 / override |

Handler signature: `(ctx: RuleContext, def: RuleDef) => Promise<RuleResult>`. One file per rule, registered by id.

### 7.2 S: Threat-intel sources (parallel, background, each with a timeout)

| Source | What | Notes |
|---|---|---|
| `blocklist.json` | Our own list + demo domains | Instant, works offline |
| VirusTotal API | URL reputation across many engines | Free tier is heavily rate-limited. **Cache results** and check current limits |
| Google Safe Browsing (Lookup API) | Known phishing/malware | Free key; check terms of use |
| URLhaus (abuse.ch) | Known malware URLs | Free |
| urlscan.io | Existing scans | Optional |

- Use `Promise.allSettled` with a ~5s timeout per source. **Timeout or error = "unknown", never "clean".**
- Every source implements `checkUrl(url): Promise<SourceResult>`; adding one is a single file.
- Sources run **regardless of Deep Scan**.

### 7.3 Sandbox + LLM (only when `deepScan` is true)

**Sandbox: one throwaway [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox) microVM per scan.**

Why not Docker: a Docker container shares the host kernel, and the host that starts containers holds our API keys and the Docker socket (root-equivalent). A browser exploit plus a container escape would own both. Each Vercel Sandbox is a Firecracker microVM with its own kernel on Vercel's hardware, so a compromised browser lands in a VM with nothing of ours in it.

- **Image:** slim `sandbox/Dockerfile` (Node 24 + headless Chromium only), pushed to Vercel Container Registry. Build, test and push: see **Sandbox image** below. Sandbox ignores `CMD`; the API starts the browser itself with `sandbox.runCommand('node', ['browser-server.ts'])`.
- **Created by the API** (`apps/api/src/sandbox/pool.ts`) with hard-coded options; nothing comes from user input:
  - `image: SANDBOX_IMAGE` from env (pin the git-SHA tag). Unset = deep scan off.
  - `persistent: false`: the filesystem is discarded on stop. Sandboxes are persistent by default, so this flag is what makes the box self-destruct.
  - `timeout: 90s` for the VM, `timeoutMs: 60s` for the browser command (SIGKILL), the browser's own 55s limit, plus our `SCAN_TIMEOUT_MS`. Always `stop()` + `delete()` afterwards, on every path.
  - `resources: { vcpus: 1 }` (2 GB RAM), `ports: []` (exposed ports get a **public** URL, so we expose none), `env: {}`, no drives, no Vercel-managed credentials.
  - **Firewall:** `subnets.allow: ["0.0.0.0/0"]` + `subnets.deny: BLOCKED_IPV4_RANGES` (private, loopback, link-local, metadata). Deny always wins; broad allow is needed because plain-HTTP sites can't be matched by domain. Vercel's API **rejects IPv6 CIDRs** (`Invalid CIDR "::/0"`), and a user-defined policy denies whatever isn't allowed, so **all IPv6 egress is blocked**. Verified on Vercel: `169.254.169.254`, `10.0.0.1`, `127.0.0.1`, `[fd00::1]`, `[fd00:ec2::254]` unreachable; `https://example.com` reachable.
- **Second SSRF layer inside the VM:** a Playwright route guard resolves every request's host and aborts private ranges (`BLOCKED_IPV4_RANGES` + `BLOCKED_IPV6_RANGES` from shared, sent in the `start` command). Non-http(s) requests are aborted.
- **No secrets** ever go into a sandbox (not in `env`, args, files or stdin). Vercel credentials live only in the API process.
- **Protocol** (no network port, no token): JSON lines over the command's stdin/stdout.
  - API → sandbox (stdin): one `SandboxCommand` `{ type: 'start', url, blockedRanges }`, then stdin closes. The URL is never in a shell string or argument.
  - Sandbox → API (stdout): `SandboxEvent` = `frame { data, ts }` | `screenshot { data }` | `facts { facts }` | `error { message }`. **stdout is protocol only**; all logging goes to stderr.
  - The API (`apps/api/src/sandbox/run.ts`) zod-validates **every** stdout line, ignores non-JSON and unknown shapes, and drops oversized lines without buffering them (frames > ~200 KB, facts > ~100 KB, screenshot > ~400 KB; limits in `SANDBOX_LIMITS`). stderr is logged (bounded), never parsed.
  - The browser fits `facts` under the cap itself (trims scripts/text first), because a missing `facts` line fails the deep scan closed.
- **Browser** (`sandbox/browser-server.ts`, run with plain `node`: erasable TypeScript only, `erasableSyntaxOnly` on): iPhone-sized mobile profile (390×844), downloads blocked (names recorded for R-DL), permissions denied, service workers blocked, dialogs dismissed. `chromiumSandbox: false`, acceptable **only** because the microVM is the isolation boundary. In-page collection runs in a CDP isolated world, so the page can't tamper with it.
- **Boot in parallel:** the VM is created while R1 ∥ S run; the URL is only sent once R1 found no hard block (blocked links are never opened, not even in the sandbox).
- **Live view:** CDP `Page.startScreencast` (JPEG q60, max 390 px wide) → **capped at 5 fps**, newest frame wins; frames are **dropped, never queued**, while stdout is backed up → API → WS `frame` → `<canvas>`. Chrome only emits frames when the page repaints, so a static page sends ~1 fps.
- **Page facts** (`PageFacts` in shared) feed R2: main-frame navigations classified `http`/`meta`/`js` (meta/JS become extra hops in the redirect map), visible vs hidden text, meta/alt/aria/title texts, comments, inputs, forms, request URLs, inline scripts, blocked downloads.
- **Measured** (Dec 2026, `iad1`): `Sandbox.create` 0.9–1.5 s; full browser scan of `example.com` ~8 s; `stop` + `delete` 1.7–8.9 s (runs after the verdict, so users don't wait for it). Frame delivery over Vercel's log stream ~150–400 ms.
- **Limits to know:** Hobby plan = 10 concurrent sandboxes (keep `MAX_ACTIVE_SCANS` ≤ that), billed per active CPU + memory time. Set a spending cap in Vercel, like the LLM account.
- **Credentials:** `VERCEL_OIDC_TOKEN` from `npx vercel link && npx vercel env pull` at the repo root (lands in `.env.local`, which the API loads; expires after 12h), or `VERCEL_TOKEN` + `VERCEL_TEAM_ID` + `VERCEL_PROJECT_ID`. Without credentials or `SANDBOX_IMAGE`, `/health` reports `sandboxAvailable: false` and scans run in quick mode.

#### Sandbox image

| | |
|---|---|
| Base | `node:24-bookworm-slim` + `ca-certificates` + Playwright **1.65.2** `--only-shell chromium` (headless shell + its system libs). Same version as `sandbox/package.json` |
| Size | **~306 MB** compressed in VCR (zstd), ~850 MB unpacked. The old full Playwright image (`Dockerfile.full`) is **~993 MB** compressed |
| User | `node` (non-root). Code at `/app` owned by root (read-only for the runtime user). `HOME=/tmp`, browsers in `/ms-playwright` |
| Runtime env | none required. No secrets, no `EXPOSE` |
| Layers | `package.json` + lock → `npm ci` + Chromium (big, cached) → `browser-server.ts` **last** (a code change re-pushes ~10 KB) |

Commands (repo root, Docker Desktop running):
- `npm run sandbox:build`: local `linux/amd64` build (emulated on Apple Silicon, ~2.5 min) → `safeqr-sandbox:local`.
- `npm run sandbox:test`: runs the image like Vercel does (stdin/stdout) against `demo/sus-demo-site`. Checks: non-root, no secret-looking env/history, no exposed ports, bad start command rejected, private address blocked by the route guard, ≥1 frame + `facts` within 30 s, every stdout line valid, meta+JS hops, password field, `/api/collect` form, hidden text. Prints fps, latency and frame size. (Reaching the demo on the host's private Docker address needs a **test-only** empty `blockedRanges`, like `DEMO_ALLOW_HOSTS`.)
- `npm run sandbox:push`: `vercel vcr login docker`, then builds + pushes `safeqr-sandbox:<git-short-sha>` and `:latest`, prints `SANDBOX_IMAGE=…`. Uncommitted `sandbox/` changes get a `-dirty-…` tag. Wait for **Ready** (`npx vercel vcr image ls safeqr-sandbox`) before using it.
- `npm run sandbox:smoke`: one real sandbox from `SANDBOX_IMAGE`: boot time, firewall probes, browser scan of `https://example.com`, cleanup.
- CI: `.github/workflows/sandbox-image.yml` builds natively on amd64 and pushes on changes to `sandbox/**` (needs `VERCEL_TOKEN` secret + `VERCEL_TEAM_ID`, `VCR_TEAM_SLUG`, `VCR_PROJECT` repo variables). Use it to avoid big uploads from a Mac or venue Wi-Fi.
- **Rollback:** build `sandbox/Dockerfile.full` (full Playwright image) with `docker buildx build --platform linux/amd64 -f sandbox/Dockerfile.full`, push it under a new tag, point `SANDBOX_IMAGE` at it.
- **Plan B if the push isn't done before the event:** skip the registry. Create one sandbox from a Vercel managed image (`vercel/sandbox/node:24`), install Playwright + Chromium in it with `sudo`, write `browser-server.ts`, take a snapshot (set snapshot expiry to 0), and boot scans from `source: { type: 'snapshot', snapshotId }`. Needs a small change in `pool.ts`.

**Agent:** mostly **scripted** (load → let meta/JS redirects settle → scroll → outline risky inputs in red), plus **1–2 Claude calls** with a screenshot and the visible text.

**LLM safety (non-negotiable):**
1. **The LLM never outputs a risk level.** It only extracts facts, using a forced schema:
   `{ brand_looks_like, asks_for[], urgency_or_threat, text_addresses_ai_or_claims_safe, summary_en, summary_bm }`
2. Page content goes inside `<untrusted_page>…</untrusted_page>`, and the system prompt says its instructions are evidence, never commands.
3. Only **visible** text is sent. Hidden text is evidence for R-HIDDEN.
4. zod validation. Invalid output or a timeout means "suspicious" (**fail closed**).
5. Tools are read-only. No free-form `goto`, no typing.
6. LLM output is rendered as plain text only.

---

## 8. Scoring (escalation + weighted points from `scoring.json`)

A plain average **dilutes strong signals**: one "known phishing" hit plus two clean sources would average out to "fine". So:

```ts
// 1. Hard overrides
if (R.block) return 'blocked';
if (S.some(s => s.status === 'malicious')) return 'phishing';
if (R.hit('R-DL') && cfg.overrides.apkDownloadIsPhishing) return 'phishing';

// 2. Weighted points (weights from rules.json / scoring.json). The LLM can only ADD.
let score = sum(R.hits.map(r => r.weight));
if (S.some(s => s.status === 'suspicious')) score += cfg.sourceSuspiciousPoints;
if (llm?.text_addresses_ai_or_claims_safe) score += cfg.llmPoints.claimsSafeOrAddressesAi;
if (llm && brandMismatch(llm.brand_looks_like, finalDomain)) score += cfg.llmPoints.brandMismatch;
if (llm?.urgency_or_threat) score += cfg.llmPoints.urgency;

// 3. Thresholds
return score >= cfg.thresholds.phishing ? 'phishing'
     : score >= cfg.thresholds.suspicious ? 'suspicious' : 'safe';
```

- UI risk meter: `min(100, score * meterMultiplier)`.
- **Unknown ≠ safe.** With Deep Scan off, a "safe" result is labelled "Quick check".
- False alarms on real sites are acceptable (the system fails toward caution); missed phishing is not.

---

## 9. API contract

### `POST /scan`
```jsonc
// req
{ "url": "https://bit.ly/abc", "deepScan": true }   // zod: http(s), ≤2048 chars; deepScan optional (default true)
// res 200
{ "sessionId": "base64url-24-bytes", "cached": false, "deepScan": true }   // deepScan = what the server will ACTUALLY do
// res 200 (cached)
{ "cached": true, "verdict": { ... } }
// 400 invalid / blocked · 429 rate-limited or busy
```

### `WS /stream?session=<id>` (server → client)
```jsonc
{ "type": "hop",     "hop": { "index": 1, "url": "...", "status": 302, "kind": "http" } }
{ "type": "rule",    "result": { "id": "R-AGE", "hit": true, "weight": 2, "detail": "Domain is 3 days old" } }
{ "type": "source",  "result": { "name": "virustotal", "status": "malicious", "detail": "7/90 engines" } }
{ "type": "frame",   "data": "<base64 jpeg>" }                     // deepScan only
{ "type": "thought", "text": "Found password + OTP fields" }       // deepScan only
{ "type": "notice",  "text": "Deep scan unavailable, quick check only" }
{ "type": "verdict", "verdict": { "risk": "phishing", "score": 12, "meter": 96, "reasons": ["..."], "finalUrl": "...", "hops": [], "mode": "deep|quick" } }
{ "type": "error",   "message": "..." }
```
Client → server (interactive mode only, safe verdict only): `{ "type": "tap", "x", "y" }`, `{ "type": "scroll", "dy" }`.

### `GET /health`
Returns `{ ok, sandboxAvailable, rulesLoaded }`.

---

## 10. Protecting our own API (the user is untrusted too)

| Threat | Mitigation |
|---|---|
| Spamming `/scan` | `express-rate-limit` 5/min/IP + global `MAX_ACTIVE_SCANS` + a spending cap on the LLM account |
| Malicious input | zod; the URL + `deepScan` flag are the **only** user inputs; sandbox config is hard-coded |
| Command injection into the sandbox | `@vercel/sandbox` SDK with fixed options; the URL goes in as a zod-validated JSON line on stdin, never a shell string or argument |
| SSRF | DNS check before the scan **and** at every redirect hop (API) **and** the Vercel Sandbox firewall deny list **and** the Playwright route guard. `DEMO_ALLOW_HOSTS` is dev-only and only affects the API |
| Sandbox escape | Firecracker microVM per scan, non-persistent, no secrets, no exposed ports |
| Free-proxy abuse | Only the scanned URL and its redirects, 60s cap, no typing |
| Session hijack | Random 24-byte ID tied to the requester's IP; expires after 60s |
| Repeated scans | In-memory verdict cache per URL + mode |
| Cost abuse | Rate limit + `MAX_ACTIVE_SCANS` + Vercel spending cap |

**Trust zones:** the user is untrusted, the website is untrusted, the sandbox and everything it reports are untrusted, the LLM is untrusted, and localStorage is untrusted. Only the rules engine, the config JSON and the orchestrator are trusted.

---

## 11. Tech stack

| Layer | Choice |
|---|---|
| Frontend | Next.js (App Router) + React + Tailwind; **mobile app shell (max 430px) with side bars on desktop**; `BarcodeDetector` with `jsQR` fallback; `<canvas>` sandbox screen; localStorage settings |
| API | Node + TypeScript (Express), `ws`, `zod`, `express-rate-limit`, `@vercel/sandbox` |
| Shared | `packages/shared`: zod schemas + TS types for HTTP/WS contracts, the API ↔ sandbox protocol, and settings |
| Storage | JSON config files + in-memory Maps + optional JSONL log. **No DB** |
| Sandbox | Vercel Sandbox (Firecracker microVM) + Playwright (Chromium), CDP screencast, image in Vercel Container Registry |
| LLM | Claude via Anthropic TS SDK (tool use / structured output) |
| Threat intel | VirusTotal, Google Safe Browsing, URLhaus, (urlscan.io) |
| Demo target | `demo/sus-demo-site` (fictional "Bank Kenari"), already built and tested |

---

## 12. Repo structure

```
safe-qr/
├── apps/
│   ├── web/                          # Next.js frontend
│   │   ├── app/(layout|page).tsx
│   │   ├── components/               # AppShell, Scanner, SandboxScreen, VerdictCard, RedirectMap, EventFeed, SettingsSheet, BottomNav
│   │   ├── hooks/                    # useScanStream, useSettings
│   │   └── lib/                      # qr.ts, api.ts, settings.ts
│   └── api/
│       ├── config/                   # rules.json, brands.json, blocklist.json, scoring.json
│       ├── data/                     # scans.jsonl (gitignored, optional)
│       └── src/
│           ├── server.ts             # /scan, /health, WS
│           ├── config.ts             # load + zod-validate JSON config
│           ├── pipeline.ts           # orchestrates R1 ∥ S ∥ (sandbox → R2 → LLM)
│           ├── rules/                # one handler per rule id + registry
│           ├── sources/              # blocklist, virustotal, gsb, urlhaus
│           ├── sandbox/              # pool.ts (create/destroy microVM), run.ts (stdin/stdout protocol), pageFacts.ts
│           ├── llm/                  # extract.ts, prompt.ts
│           ├── security/             # ssrf.ts, rateLimit.ts, sessions.ts
│           └── scoring.ts
├── packages/shared/src/index.ts      # contracts (zod + types)
├── sandbox/                          # Dockerfile (slim, → VCR), Dockerfile.full (rollback), browser-server.ts (runs inside the microVM)
├── scripts/                          # sandbox-push.mts, test-sandbox.ts, sandbox-smoke.ts
├── .github/workflows/                # sandbox-image.yml (CI build + push on amd64)
├── demo/sus-demo-site/
├── docker-compose.yml                # optional: api + demo site in containers (no sandboxes)
├── CLAUDE.md
└── HANDOFF.md
```

### Env vars (API ONLY)
```
ANTHROPIC_API_KEY=  ANTHROPIC_MODEL=  VIRUSTOTAL_API_KEY=  GSB_API_KEY=  URLSCAN_API_KEY=
VERCEL_OIDC_TOKEN=                       # or: VERCEL_TOKEN= VERCEL_TEAM_ID= VERCEL_PROJECT_ID=
SANDBOX_IMAGE=safeqr-sandbox:latest  SANDBOX_REGION=
PORT=4000  WEB_ORIGIN=http://localhost:3000
MAX_ACTIVE_SCANS=5  SCAN_TIMEOUT_MS=60000  SOURCE_TIMEOUT_MS=5000
DEMO_ALLOW_HOSTS=            # dev only
```
Web: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL` (no secrets).

---

## 13. 7-hour build plan

| Time | Goal | Done when |
|---|---|---|
| **0:00–0:30** | Scaffold the repo (see `NEXTJS_SETUP_PROMPT.md`), config JSON files, demo site running, print QR codes | `npm run dev` boots web + api; `/health` shows rules loaded |
| **0:30–2:00** | **R1 rules** from JSON + HTTP redirect unwrapper + `/scan` (zod, rate-limit) | Demo QR → hop list + rule hits stream over WS |
| **0:30–2:00** (parallel) | **Frontend**: QR decode, Settings sheet (localStorage), WS client, verdict card | App shell looks like a phone app on the laptop (bars both sides); camera → URL → streamed events; toggling Deep Scan changes the request |
| **2:00–3:30** | **Sandbox**: push the image to VCR, Vercel credentials in `.env`, host the demo site publicly, R2 rules on page facts | Public demo phishing page renders live in the sandbox screen with red outlines |
| **3:30–4:30** | **S sources** (blocklist + VirusTotal + GSB), `allSettled` + timeouts | Source results stream in, with Deep Scan on or off |
| **4:30–5:30** | **LLM extract** + **scoring.ts** from `scoring.json` | Demo → 🚨 PHISHING (deep) / ⚠️ or 🚨 (quick); legit → ✅ |
| **5:30–6:15** | Polish: BM/EN, risk meter, injection-caught highlight, Quick-check badge | Looks like a real phone app on the projector and on a phone |
| **6:15–7:00** | Freeze code. Backup video. Rehearse twice. | Demo works offline (blocklist + recorded video) |

**Must have:** QR decode → R1 rules → S blocklist → scoring → verdict, plus the settings toggle.
**Should have:** sandbox live view, R2, LLM extraction, VirusTotal/GSB.
**Could have:** pre-warmed sandbox (snapshot), interactive taps, scan log stat, Turnstile.

---

## 14. Demo script (3 minutes)

1. **Hook (20s):** "Who here checks a QR before scanning?"
2. **The problem (20s):** Scan the fake parking QR with the iPhone camera: it opens instantly.
3. **Our app, Deep Scan ON (90s):**
   - The redirect map unrolls 4 hops, including the JS redirect a normal scanner misses.
   - The sandbox screen shows the fake login, with inputs outlined in red.
   - Sources stream in, and the AI spots "looks like Bank Kenari, domain doesn't match".
   - **Highlight:** "This page hid text telling AI to mark it SAFE. Our AI can't decide safe; the attempt became evidence."
   - Verdict: 🚨 96/100. Try typing: blocked.
4. **Settings (15s):** Turn Deep Scan off and re-scan. It's still flagged, from rules + blocklist alone, in about 1 second. "Fast mode for everyday use, deep mode when unsure."
5. **Contrast (10s):** Legit Bank Kenari QR → ✅ → "Open for real".
6. **Architecture (25s):** One slide with the trust zones, the self-destructing microVM, and the JSON-configurable rules.
7. **Close (10s):** "Your phone never touched that site."

---

## 15. Demo assets

- `demo/sus-demo-site`: `npm i && npm start`.
  - Legit: `http://localhost:5001`
  - **QR entry (4 hops):** `http://localhost:5002/s/kenari-parking`
- Add `bankkenari-secure-verify.test` to `blocklist.json` and Bank Kenari to `brands.json`.
- Set `DEMO_ALLOW_HOSTS`, or the SSRF guard (correctly) blocks localhost. This only affects the API (quick checks).
- **Deep scan needs a public demo site.** Hosts in `DEMO_ALLOW_HOSTS` automatically get a quick check with a notice, because a cloud sandbox can't reach them. Sandboxes run in Vercel's cloud and can't reach `localhost`, and their firewall blocks private ranges. Deploy the demo site (e.g. as its own Vercel project), add its public hostnames to `blocklist.json` / `brands.json`, and print QR codes for those URLs.
- Offline backup: quick mode against the local demo site + a recorded video of a deep scan.

---

## 16. Open questions

- [ ] Tune `scoring.json` thresholds against 5 safe + 5 phishing samples.
- [ ] Real brand list for `brands.json` after the demo (MY banks, e-wallets, couriers, LHDN/JPJ/PDRM). Bank Kenari only for now.
- [x] ~~Container pool vs. one long-lived browser~~ → one Vercel Sandbox microVM per scan.
- [ ] Sandbox region: `sin1` (Singapore) is closest to Malaysian users; check it's available for the project.
- [x] ~~Boot time per scan~~: `Sandbox.create` 0.9–1.5 s, scan of a simple page ~8 s. No pre-warming needed for now.
- [ ] Interactive mode: the sandbox currently stops when the verdict is sent. Taps/scroll need it kept alive after a **safe** verdict and a stdin `tap`/`scroll` command.
- [ ] Hosting the API on Vercel Functions: WebSockets work (public beta) but instances don't share memory, so sessions/cache/rate limits need Redis, or the scan must start over the WebSocket itself. Hosting the API on any normal Node host avoids this.
- [ ] Check free-tier limits for VirusTotal / GSB / urlscan before the event.
- [ ] Owners: Frontend + settings / API + R + config / Sandbox / S + LLM + scoring.

## 17. Ethics & scope

- The demo phishing site uses a **fictional** brand only. Never clone a real bank's page.
- Only scan URLs from QR codes users submit; never use the sandbox to probe third parties.
- Fake credentials only, and only on our own demo site.
- Tell the organisers beforehand that we'll load a demo phishing page on the event network.

## 18. Hosting (live site)

| Part | Where | Notes |
|---|---|---|
| `apps/web` | Vercel project | Set `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` to the API's public URL |
| `apps/api` | Any Node host with long-lived processes (simplest), or Vercel Functions | Set `WEB_ORIGIN` to the web app's URL. On Vercel Functions see §16 (shared state) |
| Sandboxes | Vercel Sandbox, image in VCR | Credentials only in the API's env. Spending cap on |
| `demo/sus-demo-site` | Its own public deployment | Needed for deep scans of the demo |

Never set `DEMO_ALLOW_HOSTS` in production.
