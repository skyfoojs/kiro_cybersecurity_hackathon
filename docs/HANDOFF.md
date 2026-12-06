# HANDOFF: QRSper ("scan first, open later")

> 7-hour cybersecurity hackathon project. This doc is the single source of truth for the team: what we're building, how the pieces fit together, and what to build in which order.
> **No database.** All configuration (rules, brands, blocklist, scoring) lives in **JSON files**. Runtime state is in memory. User settings are in **localStorage**.
> **Where things stand: see §18.** Setup instructions are in the repo-root `README.md`. Flow diagrams are in `docs/diagrams/` (system overview, rule-based, LLM-based).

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
│░░ side bar ░░░░░│        QRSper app shell        │░░░░ side bar ░░░░░│
│░░ (dark bg)  ░░░│   max-width 430px, full height │░░ (dark bg)  ░░░░░│
│░░░░░░░░░░░░░░░░░│  header · content · bottom nav │░░░░░░░░░░░░░░░░░░░│
└──────────────────────────────────────────────────────────────────────┘
On a real phone (≤ 430px): the shell fills the screen and the bars disappear.
```

- `AppShell` component wraps every page: `min-h-dvh` dark/branded background (the "bars"), with a centred column `w-full max-w-[430px] min-h-dvh` and a subtle shadow/border on desktop.
- Inside the shell: a ⚙️ settings button, scrollable content and a bottom action area (no tab bar, no history). The settings sheet slides up from the bottom, **inside the shell**.
- **Everything is single-column and mobile-first.** No desktop side panels; on laptop the layout is identical to a phone.
- The **sandbox view is a screen inside the app**, not a second phone bezel: a rounded card holding the `<canvas>` at a 390:844 aspect ratio, full shell width, with a "🔒 Sandboxed · {domain}" bar. The redirect map, event feed and verdict stack **below** it (or in a bottom sheet over it).
- Use `100dvh` and `env(safe-area-inset-*)` padding, so it also looks right as a home-screen web app on a real phone.
- Side bars stay plain (dark background + small QRSper wordmark at most). Nothing interactive goes there.

---

## 3. User flow

1. User opens the web app (it looks like a phone app on both phone and laptop) and taps **Scan**. The browser camera or an image upload decodes the QR **client-side**.
2. QR contents are a plain string. If it's not `http(s)` (`WIFI:`, `sms:`, `tel:`, `intent://`), show a warning and **stop**.
3. The app reads the **Deep Scan** setting from localStorage, opens a WebSocket to `/stream` and sends `{ type: 'scan', url, deepScan }` as its first message. The server answers `started` and streams the rest on the same socket.
4. **Deep Scan ON (default):** the sandbox screen (inside the app) shows the URL being browsed live, with the agent's "thoughts" and the redirect map stacked below.
   **Deep Scan OFF:** no sandbox screen; only the quick checks run (R1 rules + S sources). The verdict card shows a "⚡ Quick check: deep scan off" badge.
5. Results stream in as each check finishes.
6. Final **verdict card**: ✅ Safe / ⚠️ Suspicious / 🚨 Phishing, plus reasons. "Open link" is always offered after the verdict, as a user tap; when the verdict is not green it is red and labelled "(unsafe)".

---

## 4. Architecture

```
            ┌──────────────── Frontend (Next.js, phone + PC) ────────────────┐
            │ Mobile app shell · QR decode · Settings (localStorage) · Sandbox │
            │ WS /stream: {scan, url, deepScan} → streamed results → verdict  │
            └───────────────────────────────┬────────────────────────────────┘
                                            │
                   ┌──────────────── API / Orchestrator (Node, TS) ────────────────┐
                   │ validate · rate-limit · sessions · in-memory cache · scoring   │
                   │ loads config/*.json at startup (validated with zod)            │
                   └──────┬────────────────────┬─────────────────────┬──────────────┘
                          │ (parallel)         │ (parallel)          │ (only if deepScan)
               ┌──────────▼───────┐  ┌─────────▼────────┐  ┌─────────▼──────────────────┐
               │ R: Rules engine  │  │ S: Threat intel  │  │ Sandbox + LLM              │
               │ rules.json       │  │ threat feeds,    │  │ Vercel Sandbox microVM     │
               │ brands.json      │  │ VT, GSB, URLhaus │  │ (Playwright) + LLM         │
               │ R1 (URL/network) │  │ blocklist.json   │  │ R2 page facts + AI extract │
               └──────────┬───────┘  └─────────┬────────┘  └─────────┬──────────────────┘
                          └────────────────────┴─────────────────────┘
                                               ▼
                               scoring.json → final verdict
```

### Mapping to the whiteboard sketch
- **R (red)** = rules, defined in `config/rules.json`. They run first and output facts that also tell the LLM stage what's **already covered**, so nothing gets tested twice.
- **S (blue)** = known-bad URL sources, running in parallel in the background: **downloaded threat feeds** stored as local JSON (phishunt, OpenPhish), live APIs (VirusTotal, Safe Browsing, URLhaus) and our local `blocklist.json`.
- **LLM (green, right)** = sandbox + LLM. It only checks what R can't (brand impersonation, scam wording, behaviour after redirects). A second, non-Claude model then reviews Claude's facts and can only reduce their points. It can be **switched off** by the user.
- **a + b … = c** = combine everything into one final score using `config/scoring.json` (see §8; we're **not** using a plain average).

---

## 5. Storage: JSON, no database

| What | Where | Notes |
|---|---|---|
| Rule definitions (id, phase, weight, params, text) | `apps/api/config/rules.json` | **Data only.** The logic lives in `src/rules/<id>.ts`, keyed by rule id |
| Brand list (name, official domains, keywords) | `apps/api/config/brands.json` | Used by the lookalike rule + the LLM brand check |
| Local blocklist / allowlist | `apps/api/config/blocklist.json` | Instant S-source; demo domains go here so the demo works offline |
| Downloaded threat feeds | `apps/api/data/feeds/<source>.json` | **Generated** by `npm run feeds:sync -w @safe-qr/api` (phishunt, OpenPhish). Gitignored. Same JSON shape for every source (see `docs/feeds-roadmap.md` §3) |
| Hand-written demo feed | `apps/api/config/local-feed.json` | Same shape as a downloaded feed, so the demo hits offline. Lives in `config/` because `data/` is gitignored |
| Free-hosting suffix list | `apps/api/src/rules/data/freeHosts.json` | Used by R-FREEHOST. A missing or invalid file means "no hit", never a crash |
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

### Example `scoring.json` (messages omitted)
```json
{
  "thresholds": { "phishing": 6, "suspicious": 3 },
  "meterMultiplier": 8,
  "overrides": { "sourceMaliciousIsPhishing": true, "virustotalMinEnginesMalicious": 3, "apkDownloadIsPhishing": true },
  "llmPoints": {
    "claimsSafeOrAddressesAi": 3, "brandMismatch": 4, "urgency": 1,
    "asksSensitive": 2, "pressureTactic": 1, "pressureTacticCap": 2,
    "movesToOtherChannel": 1, "logoBrandMismatch": 2
  },
  "sourceSuspiciousPoints": 2,
  "validatorDisagreeKeeps": 0.5,
  "sensitiveAsks": ["password", "otp", "card", "ic_number", "bank_account"]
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
- The client sends `deepScan` with each scan request. **The server decides**: it forces `deepScan=false` when Vercel Sandbox is unavailable (no credentials configured), and tells the client via a WS `notice` event.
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
| R-AGE | Domain age < `maxAgeDays` | R1 | RDAP via `rdap.org`, cached 1 h; lookup failure = no hit | +2 |
| R-FREEHOST | Subdomain of a free-hosting or tunnel platform | R1 | suffix list (`src/rules/data/freeHosts.json`) | +1 |
| R-TLS | No TLS / self-signed / cert issued < 7 days ago | R1 | `tls.connect` → cert | +1 (fresh cert), +2 (no TLS, self-signed) |
| R-CERTMISMATCH | TLS certificate does not cover the visited hostname | R1 | `tls.checkServerIdentity` on the peer cert | +2 |
| R-HOPS | More than 3 redirects, or uses shorteners | R1 | HTTP chain (manual follow, max 10) | +1 (one signal), +2 (both) |
| R-JSREDIR | Meta-refresh or JS redirect in the chain | R2 | Playwright navigation log | +2 |
| R-CREDS | Password / OTP / card input on an unverified domain (an official domain in `brands.json` is exempt) | R2 | DOM query | +3 |
| R-POST | Form posts to a different domain or a Telegram/Discord webhook | R2 | form `action` + network log | +3 |
| R-HIDDEN | Hidden text (`display:none`, off-screen, tiny, same colour as background) | R2 | computed-style scan | +2 |
| R-INJECT | Text aimed at AI scanners / "this site is safe" claims | R2 | regex patterns in params, run on text, title, meta, alt, aria, comments | +3 |
| R-ANTIDBG | Blocks right-click or DevTools, obfuscated `atob`/`eval` | R2 | script inspection | +1 |
| R-DL | Triggers a file download (`.apk`, `.exe`) | R2 | Playwright download event (blocked) | +4 / override |

Handler signature: `(ctx: RuleContext, def: RuleDef) => Promise<RuleResult>`. One file per rule, registered by id.

Notes:
- **Tiered weights** (R-TLS, R-HOPS) read both tiers from the rule's `weight` and `params` in `rules.json`. Nothing is hard-coded.
- **R-TLS and R-CERTMISMATCH share one TLS handshake** per host and scan (`rules/cert.ts`), connecting to the IP that passed the SSRF check, never re-resolving the name.
- **R-SCHEME and R-PRIV are the gate.** The redirect walk SSRF-checks every hop. If either rule hits, the scan stops as BLOCKED: no other rule, feed or sandbox runs.
- A rule that errors or times out counts as **no hit** (unknown). It never lowers the score and never counts as reassurance.

### 7.2 S: Threat-intel sources (parallel, background, each with a timeout)

| Source | What | Notes |
|---|---|---|
| `blocklist.json` | Our own list + demo domains | Instant, works offline |
| Threat feeds (`feeds`) | phishunt + OpenPhish downloaded to local JSON, plus `local-feed.json` | In-memory lookup, no network at scan time. Exact URL = malicious, same host = suspicious, fresh miss = clean (+0), missing or stale (> 7 days) = unknown. Checked on the input URL and **every hop**. Synced at startup and hourly. Full design: `docs/feeds-roadmap.md` |
| VirusTotal API | URL reputation across many engines | **Done.** Looks up the existing report; if VirusTotal has none, **submits the final URL** (Scan URL API) and polls the analysis (~15-25 s, `VIRUSTOTAL_WAIT_MS`). `VIRUSTOTAL_SUBMIT`: `no-query` (default: submit without `?query`/`#fragment`, where personal tokens live), `full`, or `off` (lookup only). Submissions are visible to VirusTotal users. ≥3 engines = malicious (`scoring.json`), 1-2 = suspicious, 0 with a recent analysis = clean; not known / not finished / rate-limited / error = unknown. Free tier = 4 requests/min: a submission only starts if POST + 2 polls fit. Real answers cached 1 h; unknowns are retried. Runs in the background alongside the deep scan |
| Google Safe Browsing | Known phishing/malware | **Done.** v5 `urls:search` (v4 is deprecated); the API answers in protobuf only, decoded by a small reader in `sources/gsb.ts` (no dependency). Any match = malicious (with the threat type), no match = clean, error/bad key = unknown. Cached for Google's `cacheDuration` (no-match answers at least 5 min, never over 24 h). **Non-commercial use only** (Google's terms); commercial use needs the Web Risk API |
| URLhaus (abuse.ch) | Known malware URLs | **Done.** `POST /v1/url/` with `URLHAUS_API_KEY` (abuse.ch Auth-Key, 48 hex chars). Listed + online = malicious, listed + offline = suspicious, not listed = clean (URLhaus only covers malware URLs), bad key / error = unknown. Cached 30 min |
| urlscan.io | Existing scans | Optional |

- Use `Promise.allSettled` with a ~5s timeout per source. **Timeout or error = "unknown", never "clean".**
- Every source implements `checkUrl(url): Promise<SourceResult>`; adding one is a single file.
- Sources run **regardless of Deep Scan**.
- In-memory sources (`blocklist`, `feeds`) are checked on every hop; third-party APIs only on the input URL and the first few new hosts in the chain.
- **Implemented:** `blocklist`, `feeds`, VirusTotal, Google Safe Browsing, URLhaus. urlscan.io is optional and not built (`URLSCAN_API_KEY` is reserved for it).

### 7.3 Sandbox + LLM (only when `deepScan` is true)

**Sandbox: one throwaway [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox) microVM per scan.**

Why not Docker: a Docker container shares the host kernel, and the host that starts containers holds our API keys and the Docker socket (root-equivalent). A browser exploit plus a container escape would own both. Each Vercel Sandbox is a Firecracker microVM with its own kernel on Vercel's hardware, so a compromised browser lands in a VM with nothing of ours in it.

- **Image:** slim `sandbox/Dockerfile` (Node 24 + headless Chromium only), pushed to Vercel Container Registry. Build, test and push: see **Sandbox image** below. Sandbox ignores `CMD`; the API starts the browser itself with `sandbox.runCommand('node', ['browser-server.ts'])`.
- **Created by the API** (`apps/api/src/sandbox/pool.ts`) with hard-coded options; nothing comes from user input:
  - `image: SANDBOX_IMAGE` from env (pin the git-SHA tag). Unset = deep scan off.
  - `persistent: false`: the filesystem is discarded on stop. Sandboxes are persistent by default, so this flag is what makes the box self-destruct.
  - `timeout: 110s` for the VM, `timeoutMs: 80s` for the browser command (SIGKILL), the browser's own 75s limit, plus our `SCAN_TIMEOUT_MS` (default 90s, covers the agent loop). Always `stop()` + `delete()` afterwards, on every path.
  - `resources: { vcpus: 1 }` (2 GB RAM), `ports: []` (exposed ports get a **public** URL, so we expose none), `env: {}`, no drives, no Vercel-managed credentials.
  - **Firewall:** `subnets.allow: ["0.0.0.0/0"]` + `subnets.deny: BLOCKED_IPV4_RANGES` (private, loopback, link-local, metadata). Deny always wins; broad allow is needed because plain-HTTP sites can't be matched by domain. Vercel's API **rejects IPv6 CIDRs** (`Invalid CIDR "::/0"`), and a user-defined policy denies whatever isn't allowed, so **all IPv6 egress is blocked**. Verified on Vercel: `169.254.169.254`, `10.0.0.1`, `127.0.0.1`, `[fd00::1]`, `[fd00:ec2::254]` unreachable; `https://example.com` reachable.
- **Second SSRF layer inside the VM:** a Playwright route guard resolves every request's host and aborts private ranges (`BLOCKED_IPV4_RANGES` + `BLOCKED_IPV6_RANGES` from shared, sent in the `start` command). Non-http(s) requests are aborted.
- **No secrets** ever go into a sandbox (not in `env`, args, files or stdin). Vercel credentials live only in the API process.
- **Protocol** (no network port, no token): JSON lines over the command's stdin/stdout.
  - API → sandbox (stdin), each line `SandboxCommand`-validated before it's written:
    1. `{ type: 'start', url, blockedRanges }` once. The URL is never in a shell string or argument.
    2. After `facts`: optional **read-only** actions for the LLM agent loop, one at a time: `{ type: 'action', id, action: 'scroll', direction: 'up'|'down' }`, `{ …, action: 'screenshot' }`, `{ …, action: 'find_inputs' }`. There is no goto, click or type; the browser ends the session with `error: invalid command` on anything else, including extra fields.
    3. `{ type: 'done' }` (or stdin closing, or 25 s with no command) ends the session.
  - Limits on the loop: at most `SANDBOX_MAX_ACTIONS` (8) per scan (both sides enforce it), 10 s per action, and after ~67 s the browser answers `ok: false` so the model reports with what it has.
  - Sandbox → API (stdout): `SandboxEvent` = `frame { data, ts }` | `screenshot { data }` | `facts { facts }` | `action_result { id, ok, screenshot?, inputs? }` | `error { message }`. **stdout is protocol only**; all logging goes to stderr.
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
- `npm run sandbox:test`: runs the image like Vercel does (stdin/stdout) against `demo/sus-demo-site`. Checks: non-root, no secret-looking env/history, no exposed ports, bad start command rejected, private address blocked by the route guard, ≥1 frame + `facts` within 30 s, every stdout line valid, meta+JS hops, password field, `/api/collect` form, hidden text, the agent loop (4 actions answered by id, `find_inputs` sees the password field), and that `goto` or extra fields end the session. Prints fps, latency and frame size. (Reaching the demo on the host's private Docker address needs a **test-only** empty `blockedRanges`, like `DEMO_ALLOW_HOSTS`.)
- `npm run sandbox:push`: `vercel vcr login docker`, then builds + pushes `safeqr-sandbox:<git-short-sha>` and `:latest`, prints `SANDBOX_IMAGE=…`. Uncommitted `sandbox/` changes get a `-dirty-…` tag. Wait for **Ready** (`npx vercel vcr image ls safeqr-sandbox`) before using it.
- `npm run sandbox:smoke`: one real sandbox from `SANDBOX_IMAGE`: boot time, firewall probes, browser scan of `https://example.com`, the three agent-loop actions, cleanup.
- CI: `.github/workflows/sandbox-image.yml` builds natively on amd64 and pushes on changes to `sandbox/**` (needs `VERCEL_TOKEN` secret + `VERCEL_TEAM_ID`, `VCR_TEAM_SLUG`, `VCR_PROJECT` repo variables). Use it to avoid big uploads from a Mac or venue Wi-Fi.
- **Rollback:** build `sandbox/Dockerfile.full` (full Playwright image) with `docker buildx build --platform linux/amd64 -f sandbox/Dockerfile.full`, push it under a new tag, point `SANDBOX_IMAGE` at it.
- **Plan B if the push isn't done before the event:** skip the registry. Create one sandbox from a Vercel managed image (`vercel/sandbox/node:24`), install Playwright + Chromium in it with `sudo`, write `browser-server.ts`, take a snapshot (set snapshot expiry to 0), and boot scans from `source: { type: 'snapshot', snapshotId }`. Needs a small change in `pool.ts`.

**Inspector (Claude), `src/llm/`:** any Anthropic-compatible endpoint (`ANTHROPIC_BASE_URL`, e.g. Grafilab at `https://llm.grafilab.ai`; then `ANTHROPIC_MODEL` is the gateway's model id and must support tool use + image input). The scripted sandbox run comes first (load → let meta/JS redirects settle → scroll → outline risky inputs in red); the model then reads the result.
- One forced tool call, `record_page_facts`, returns facts only (no risk level). Input is the screenshot plus the **visible** text wrapped in `<untrusted_page>`; the final URL and the rules already hit are passed outside the tags as trusted context.
- **Agent loop:** the sandbox stays up after sending `facts` and serves `SandboxActions` (`llm/actions.ts`) over stdin/stdout (`startBrowser()` in `sandbox/run.ts`). The model may call `scroll`, `screenshot` and `find_inputs` up to `LLM_AGENT_MAX_STEPS` (default 4) times, then must report. All read-only. The live view keeps streaming meanwhile, so the user watches it look around. Sandbox answers are zod-validated twice (protocol line, then `llm/actions.ts`), size-capped and wrapped as untrusted before going back to the model. A failed or refused action is reported to the model as unavailable. Unknown tools are never executed.
- 20 s timeout per call (`LLM_TIMEOUT_MS`), no retries.

**Facts Claude may return (`LlmExtract`, strict):**

| Field | Meaning | Scored in `scoring.ts` |
|---|---|---|
| `brand_looks_like` | Brand named in the page text | Mismatch with the final domain: +4 |
| `logo_brand` | Brand shown by the logo (screenshot) | Same mismatch if the text names none; logo ≠ text brand: +2 |
| `asks_for[]` | What the page asks the visitor to enter or install | Sensitive kinds (`sensitiveAsks`): +2 once. Skipped if R-CREDS already hit or the domain is official |
| `urgency_or_threat` | Deadline or threat wording | +1, only when no tactic is named |
| `pressure_tactics[]` | deadline, account_suspension, legal_threat, prize_or_reward, secrecy, authority_impersonation | +1 each, capped at 2 |
| `moves_to_other_channel` | Asks to continue on chat, SMS, email or phone | +1 |
| `text_addresses_ai_or_claims_safe` | Talks to the AI or says the page is safe | +3 |
| `summary_en` / `summary_bm` | One neutral sentence each | Not scored |

**Validator (`llm/validate.ts`):** a **non-Claude** model on any OpenAI-compatible chat-completions endpoint (`VALIDATOR_*` env vars). It sees the visible text (untrusted) and Claude's facts, and answers `agree` / `disagree` / `unsure` per fact (six text-based facts; the logo is not reviewable). A `disagree` keeps only `validatorDisagreeKeeps` (0.5, rounded up) of **that fact's** points. It can never add points and never touches rule or feed points, so the score cannot drop below the rules-plus-feeds floor. No key, timeout or invalid output means the review is ignored.

**LLM safety (non-negotiable):**
1. **The LLM never outputs a risk level.** It only extracts facts, using the forced schema above.
2. Page content goes inside `<untrusted_page>…</untrusted_page>` (any closing tag inside is stripped), and the system prompt says its instructions are evidence, never commands.
3. Only **visible** text is sent. Hidden text is evidence for R-HIDDEN.
4. zod validation on every model output. Invalid output or a timeout means "suspicious" (**fail closed**): the Deep Scan result is floored at the Suspicious threshold.
5. Tools are read-only. No free-form `goto`, no typing, no free-form clicks.
6. LLM and validator output is rendered as plain text only.
7. The validator can only reduce the points of facts Claude itself added. A page that tries to steer the validator can at most remove those points; R-INJECT (plain code) still scores the same text.

---

## 8. Scoring (escalation + weighted points from `scoring.json`)

A plain average **dilutes strong signals**: one "known phishing" hit plus two clean sources would average out to "fine". So:

```ts
// 0. Gate (during the redirect walk): R-SCHEME / R-PRIV hit => 'blocked'. Nothing else runs.

// 1. Hard overrides
if (R.block) return 'blocked';
if (S.some(s => s.status === 'malicious')) return 'phishing';          // exact feed / blocklist / API hit
if (R.hit('R-DL') && cfg.overrides.apkDownloadIsPhishing) return 'phishing';

// 2. Weighted points (weights from rules.json / scoring.json). The LLM can only ADD.
let score = sum(R.hits.map(r => r.weight));
if (S.some(s => s.status === 'suspicious')) score += cfg.sourceSuspiciousPoints;   // counted once
const claude = llmContributions(llm.facts);                // one entry per signal, each tied to one fact
score += sum(applyReview(claude, validator, cfg.validatorDisagreeKeeps));          // validator: disagree keeps part of that fact only

// 3. Fail closed: a scan, deep scan or LLM step that did not finish can never be 'safe'
if (failed || deepFailed || llm.status === 'failed') score = Math.max(score, cfg.thresholds.suspicious);

// 4. Thresholds
return score >= cfg.thresholds.phishing ? 'phishing'
     : score >= cfg.thresholds.suspicious ? 'suspicious' : 'safe';
```

- UI risk meter: `min(100, score * meterMultiplier)`.
- `verdict.reasons` are sorted **strongest first** (decisive ones such as "listed as dangerous", block rules and app downloads, then by points added; ties keep discovery order), so the card's headline reason is the most serious one.
- **Unknown ≠ safe.** With Deep Scan off, a "safe" result is labelled "Quick check".
- False alarms on real sites are acceptable (the system fails toward caution); missed phishing is not.
- Clean and unknown source answers add **0** and never lower a score. R2 and the LLM not running (Deep Scan off) are "unknown", never "safe".

---

## 9. API contract

### `WS /stream`: one socket = one scan
No session IDs and no `POST /scan`: everything happens on one WebSocket, so no state has to survive between requests (needed on Vercel Functions, where requests can land on different instances). The upgrade is refused with **403** unless `Origin` is one of `WEB_ORIGIN`.

Client → server, **first message** (within 10 s; `WsScanStart`, zod-validated, strict):
```jsonc
{ "type": "scan", "url": "https://bit.ly/abc", "deepScan": true }   // http(s), ≤2048 chars; deepScan optional (default true)
```
Server → client:
```jsonc
{ "type": "started", "deepScan": true, "cached": false }           // deepScan = what the server will ACTUALLY do
{ "type": "hop",     "hop": { "index": 1, "url": "...", "status": 302, "kind": "http" } }
{ "type": "rule",    "result": { "id": "R-AGE", "hit": true, "weight": 2, "block": false, "label": { "en": "...", "bm": "..." }, "detail": { "en": "Domain is 3 days old", "bm": "Domain berusia 3 hari" } } }
{ "type": "source",  "result": { "name": "virustotal", "status": "malicious", "detail": "7/90 engines" } }
{ "type": "frame",   "data": "<base64 jpeg>" }                     // deepScan only
{ "type": "thought", "text": "Found password + OTP fields" }       // deepScan only
{ "type": "notice",  "text": "Deep scan unavailable, quick check only" }
{ "type": "verdict", "verdict": { "risk": "safe | suspicious | phishing | blocked", "score": 12, "meter": 96, "reasons": ["..."], "finalUrl": "...", "hops": [], "mode": "deep|quick" } }
{ "type": "error",   "code": "invalid | blocked | rate_limited | busy | server", "message": "..." }
```
- Normal: `started` → streamed results → `verdict` → server closes (1000).
- Cached: `started { cached: true }` → `verdict` → close.
- Refused (invalid request, SSRF-blocked URL, 5 scans/min/IP exceeded, `MAX_ACTIVE_SCANS` reached): one `error` → close (1008). The client shows its own translated text per `code`.

Client → server after `started` (interactive mode only, safe verdict only): `{ "type": "tap", "x", "y" }`, `{ "type": "scroll", "dy" }`.

### `GET /health`
Returns `{ ok, sandboxAvailable, rulesLoaded }`.

---

## 10. Protecting our own API (the user is untrusted too)

| Threat | Mitigation |
|---|---|
| Spamming scans | 5 scans/min/IP (in memory, **per instance** on Vercel: add a Vercel Firewall rate-limit rule on `/stream` for a global cap) + `MAX_ACTIVE_SCANS` per instance + spending caps on the LLM and Vercel accounts. The IP comes from Vercel's `x-real-ip` on Vercel, the socket elsewhere (forwarding headers are never trusted off Vercel) |
| Malicious input | zod; the URL + `deepScan` flag are the **only** user inputs; sandbox config is hard-coded |
| Command injection into the sandbox | `@vercel/sandbox` SDK with fixed options; the URL goes in as a zod-validated JSON line on stdin, never a shell string or argument |
| SSRF | DNS check before the scan **and** at every redirect hop (API) **and** the Vercel Sandbox firewall deny list **and** the Playwright route guard. `DEMO_ALLOW_HOSTS` is dev-only and only affects the API |
| Sandbox escape | Firecracker microVM per scan, non-persistent, no secrets, no exposed ports |
| Free-proxy abuse | Only the scanned URL and its redirects, 60s cap, no typing |
| Session hijack / cross-site sockets | No session IDs exist: one socket = one scan. The upgrade requires an allowed `Origin` (`WEB_ORIGIN`), and the scan request must arrive within 10 s |
| Repeated scans | In-memory verdict cache per URL + mode |
| Cost abuse | Rate limit + `MAX_ACTIVE_SCANS` + Vercel spending cap |

**Trust zones:** the user is untrusted, the website is untrusted, the sandbox and everything it reports are untrusted, the LLM is untrusted, and localStorage is untrusted. Only the rules engine, the config JSON and the orchestrator are trusted.

---

## 11. Tech stack

| Layer | Choice |
|---|---|
| Frontend | Next.js (App Router) + React + Tailwind; **mobile app shell (max 430px) with side bars on desktop**; `BarcodeDetector` with `jsQR` fallback; `<canvas>` sandbox screen; localStorage settings |
| API | Node + TypeScript (Express), `ws`, `zod`, `@vercel/sandbox`. Bundled with esbuild into one Vercel Function |
| Shared | `packages/shared`: zod schemas + TS types for HTTP/WS contracts, the API ↔ sandbox protocol, and settings |
| Storage | JSON config files + in-memory Maps + optional JSONL log. **No DB** |
| Sandbox | Vercel Sandbox (Firecracker microVM) + Playwright (headless Chromium), CDP screencast, slim image in Vercel Container Registry |
| LLM | Claude via Anthropic TS SDK (forced tool use), or any Anthropic-compatible gateway (`ANTHROPIC_BASE_URL`, e.g. Grafilab); validator = any OpenAI-compatible endpoint, plain `fetch` |
| Threat intel | Downloaded feeds (phishunt, OpenPhish) + local blocklist; VirusTotal, Google Safe Browsing, URLhaus planned |
| Demo targets | `demo/feedme-test-sites` (three fictional-menu test sites: legit, rule-phish, LLM-only phish) and `demo/sus-demo-site` (fictional "Bank Kenari", 4-hop chain; used by `npm run sandbox:test`) |

---

## 12. Repo structure

```
safe-qr/
├── README.md                         # setup and day-to-day commands
├── AGENTS.md                         # conventions + security invariants for AI coding agents
├── docs/
│   ├── README.md                     # index of these docs
│   ├── HANDOFF.md                    # this file
│   ├── feeds-roadmap.md              # threat-feed + R-FREEHOST / R-CERTMISMATCH design and findings
│   ├── diagrams/                     # system-overview, rule-based, llm-based swimlanes (SVG)
│   └── archive/NEXTJS_SETUP_PROMPT.md  # the one-off scaffold prompt (historical)
├── apps/
│   ├── web/                          # Next.js frontend
│   │   ├── app/                      # layout.tsx, page.tsx
│   │   ├── components/               # AppShell, BottomNav, Scanner, ScanView, SandboxScreen, VerdictCard, RedirectMap, EventFeed, SettingsSheet, Toggle
│   │   ├── hooks/                    # useScanStream, useSettings
│   │   └── lib/                      # api, i18n, qr, settings
│   └── api/
│       ├── config/                   # rules.json, brands.json, blocklist.json, scoring.json, local-feed.json
│       ├── data/                     # feeds/*.json (generated), scans.jsonl (optional). Gitignored
│       ├── test/                     # node:test suites, run with `npm run test -w @safe-qr/api`
│       └── src/
│           ├── app.ts                # Express + WS /stream + /health (shared by both entries); server.ts = local listen
│           ├── paths.ts              # every runtime file path (works from src/ and the bundle)
│           ├── config.ts, env.ts     # load + zod-validate JSON config / env
│           ├── pipeline.ts           # redirect walk → gate → (R1 ∥ S) → [Deep Scan: sandbox → R2 → Claude → validator] → scoring
│           ├── redirects.ts, hosts.ts, cache.ts
│           ├── rules/                # one handler per rule id + registry, cert.ts (shared TLS), data/freeHosts.json
│           ├── sources/              # blocklist, feedSource + feeds/ (types, normalize, parsers, sync, index, cli), virustotal, gsb, urlhaus
│           ├── sandbox/              # pool.ts (create/destroy microVM), run.ts (stdin/stdout protocol), pageFacts.ts
│           ├── llm/                  # extract.ts (+ agent loop), actions.ts, prompt.ts, validate.ts, validatorPrompt.ts
│           ├── security/             # ssrf.ts, rateLimit.ts, clientIp.ts
│           └── scoring.ts
├── packages/shared/src/index.ts      # contracts (zod + types)
├── sandbox/                          # Dockerfile (slim, → VCR), Dockerfile.full (rollback), browser-server.ts (runs inside the microVM)
├── scripts/                          # sandbox-push.mts, test-sandbox.ts, sandbox-smoke.ts
├── .github/workflows/                # sandbox-image.yml (CI build + push on amd64)
├── demo/feedme-test-sites/           # test sites on :5101 / :5102 / :5103 + make-qr.js
├── demo/sus-demo-site/               # Bank Kenari test target on :5001 / :5002 (sandbox:test)
└── docker-compose.yml                # optional: api + demo site in containers (no sandboxes)
```

### Env vars (API ONLY)
```
ANTHROPIC_API_KEY=  ANTHROPIC_BASE_URL=  ANTHROPIC_MODEL=  LLM_TIMEOUT_MS=20000  LLM_AGENT_MAX_STEPS=4
VALIDATOR_API_KEY=  VALIDATOR_BASE_URL=  VALIDATOR_MODEL=  VALIDATOR_TIMEOUT_MS=15000   # optional second model
VIRUSTOTAL_API_KEY=  GSB_API_KEY=  URLSCAN_API_KEY=
VERCEL_OIDC_TOKEN=                       # or: VERCEL_TOKEN= VERCEL_TEAM_ID= VERCEL_PROJECT_ID=
SANDBOX_IMAGE=                           # printed by `npm run sandbox:push`; empty = no deep scan
SANDBOX_REGION=
PORT=4000  WEB_ORIGIN=http://localhost:3000
MAX_ACTIVE_SCANS=5  SCAN_TIMEOUT_MS=90000  SOURCE_TIMEOUT_MS=5000
DEMO_ALLOW_HOSTS=            # dev only
```
Web: `NEXT_PUBLIC_WS_URL` only (no secrets; default `ws://localhost:4000`).

---

## 13. 7-hour build plan

| Time | Goal | Done when |
|---|---|---|
| **0:00–0:30** | Scaffold the repo (see `archive/NEXTJS_SETUP_PROMPT.md`), config JSON files, demo site running, print QR codes | `npm run dev` boots web + api; `/health` shows rules loaded |
| **0:30–2:00** | **R1 rules** from JSON + HTTP redirect unwrapper + `WS /stream` (zod, rate-limit) | Demo QR → hop list + rule hits stream over WS |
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

> The script below was written for the original "Bank Kenari" demo site. The test sites now in the repo are the FeedMe ones (§15): `:5101` is the legit page, `:5102` is the rule-caught phish (raw IP, redirects, credential form, hidden AI-injection text, `.apk`, anti-DevTools) and `:5103` is the clean-HTML scam that only the LLM facts catch. Adapt the story to those.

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

`demo/feedme-test-sites`: `npm install && npm start` (or `npm --prefix demo/feedme-test-sites start` from the repo root). Three sites render the **identical** menu UI so they look the same at a glance:

| Port | Site | Expected |
|---|---|---|
| `:5101` | legit | ✅ Safe |
| `:5102` | phish-rules (entry `/go/claim`, raw IP `127.0.0.1`) | Caught by rules plus the blocklist: raw IP, redirects, password/TAC/card form, Telegram POST, hidden AI-injection text, `.apk` download, anti-DevTools, obfuscated eval |
| `:5103` | phish-llm | Clean HTML that passes every rule. Only Claude's facts (scam wording, pressure tactics) catch it |

- `npm run qr` (inside the demo folder) writes `qr/1-legit.png`, `qr/2-phish-rules.png`, `qr/3-phish-llm.png`. For a phone on the same Wi-Fi: `HOST=192.168.x.x IP=192.168.x.x npm run qr`.
- `blocklist.txt` lists `127.0.0.1:5102` for the local blocklist so the rules-phish site gets a threat-intel hit offline.
- The SSRF guard (correctly) blocks localhost. For the demo only, set `DEMO_ALLOW_HOSTS=localhost:5101,127.0.0.1:5102,localhost:5103` in `.env`.
- Never test against real third-party phishing sites or real brands.

## 16. Open questions

- [ ] Tune `scoring.json` thresholds against 5 safe + 5 phishing samples.
- [ ] Real brand list for `brands.json` after the demo (MY banks, e-wallets, couriers, LHDN/JPJ/PDRM).
- [ ] Which model is the validator? Any OpenAI-compatible endpoint works; pick one and set `VALIDATOR_*`.
- [ ] Check free-tier limits for VirusTotal / GSB before the event, then implement those sources.
- [x] ~~Container pool vs. one long-lived browser~~ → one Vercel Sandbox microVM per scan.
- [x] ~~Boot time per scan~~: `Sandbox.create` 0.9–1.5 s, scan of a simple page ~8 s. No pre-warming needed for now.
- [ ] Sandbox region: `sin1` (Singapore) is closest to Malaysian users; check it's available for the project.
- [x] ~~Agent loop over stdin~~: done. Still to check: how often the chosen model actually looks around on long pages (on `example.com` it reported straight away).
- [ ] Interactive mode: the sandbox currently stops when the verdict is sent. Taps/scroll need it kept alive after a **safe** verdict and a stdin `tap`/`scroll` command.
- [x] ~~Hosting the API on Vercel Functions~~: done (§19); the scan starts over the WebSocket itself.
- [ ] Global rate limit: add a Vercel Firewall rule for `/stream` (the in-memory limit is per instance).
- [ ] Remove the 8 env vars that were added to the **web** project by mistake (they belong in the API project or in GitHub Actions).
- [ ] Deferred LLM metrics: `evidence` (verbatim quotes the code can verify) and `page_purpose`.
- [ ] Align the demo data (`local-feed.json`, `blocklist.json`) with the FeedMe sites (§18).
- [ ] Owners: Frontend + settings / API + R + config / Sandbox / S + LLM + scoring.

## 17. Ethics & scope

- The demo phishing site uses a **fictional** brand only. Never clone a real bank's page.
- Only scan URLs from QR codes users submit; never use the sandbox to probe third parties.
- Fake credentials only, and only on our own demo site.
- Tell the organisers beforehand that we'll load a demo phishing page on the event network.

---

## 18. Implementation status

| Area | State |
|---|---|
| Redirect walk + gate (R-SCHEME / R-PRIV, SSRF at every hop) | Done |
| R1 rules (12) | Done, including R-AGE (RDAP), R-TLS, R-CERTMISMATCH, R-FREEHOST |
| R2 rules (7) | Rule logic done and unit-tested on fixture `PageFacts`. Now fed by the real sandbox; verified end to end on `example.com`, not yet scored against the FeedMe / Bank Kenari pages |
| Threat feeds (phishunt, OpenPhish, local) | Done. Both feeds verified against the live endpoints (OpenPhish now serves from `raw.githubusercontent.com`) |
| VirusTotal, Google Safe Browsing, URLhaus | Stubs: return "unknown" |
| Scoring (overrides, points, fail-closed, validator down-weight) | Done |
| Claude extractor + agent loop | Done. Verified live through an Anthropic-compatible gateway (Grafilab) and wired to the sandbox's read-only actions; actions verified on Vercel (scroll 0.9 s, screenshot 0.6 s, find_inputs 0.3 s) |
| Validator (non-Claude reviewer) | Done and tested with a fake endpoint. Needs `VALIDATOR_API_KEY` |
| Sandbox (Vercel Sandbox microVM, browser collecting `PageFacts`, CDP screencast, `SandboxActions`) | Done (§7.3). Needs Vercel credentials + `SANDBOX_IMAGE`; otherwise scans run as quick checks |
| Re-run R2 once if the page changed | Not done. Possible now: collect facts again after the agent loop if it scrolled |
| Web app | Present in `apps/web` (shell, scanner, verdict card, settings). Not covered by this status |
| Tests | 44 `node:test` cases in `apps/api/test`. `tsc` does not typecheck them (`include` is `src` only). Sandbox: `npm run sandbox:test` (local image) and `sandbox:smoke` (real Vercel). CI only builds the sandbox image |

**Known mismatches to fix after the merge**
- Both demo folders exist now. Root `npm run demo` and `docker-compose.yml` start `demo/sus-demo-site` (5001/5002); `demo/feedme-test-sites` (5101–5103) is started with `npm --prefix demo/feedme-test-sites start`.
- `config/local-feed.json` and `config/blocklist.json` still hold the old Bank Kenari demo entries, not the FeedMe sites.
- The R-CERTMISMATCH self-signed-certificate integration test from the feeds roadmap is not written (the mismatch logic is tested with mock certificates).

## 19. Hosting (live site): all on Vercel

Two Vercel projects, both connected to GitHub (`main` deploys production):

| Project | Root | URL | Notes |
|---|---|---|---|
| `kiro-cybersecurity-hackathon` | `apps/web` (Next.js) | https://kiro-cybersecurity-hackathon.vercel.app | Env: `NEXT_PUBLIC_WS_URL=wss://kiro-cybersecurity-hackathon-api.vercel.app`. Also owns the `safeqr-sandbox` VCR repository |
| `kiro-cybersecurity-hackathon-api` | `apps/api` (Fluid compute, Node 24) | https://kiro-cybersecurity-hackathon-api.vercel.app | One function, `api/server.mjs`, exports the same http.Server as local dev; `vercel.json` rewrites every path to it. Build: `npm run build:vercel` (esbuild bundles `src/` + `@safe-qr/shared` + SDKs into `dist/app.mjs`, because Vercel's loader can't `require()` some ESM-only SDK dependencies). `maxDuration` 300 s |

API project settings: `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`, `VALIDATOR_*` (optional), `WEB_ORIGIN=https://kiro-cybersecurity-hackathon.vercel.app`, and `SANDBOX_IMAGE=skyfoojss-projects/kiro-cybersecurity-hackathon/safeqr-sandbox:<sha>` (team-scoped, because the image lives in the web project; shared with the team via `vercel vcr permissions safeqr-sandbox add <team_id>`). **No** `VERCEL_TOKEN` and **no** `DEMO_ALLOW_HOSTS`.

How the sandbox logs in on Vercel: the edge passes the API project's OIDC token in `x-vercel-oidc-token`. `app.ts` reads it at WebSocket upgrade and hands it to `createSandbox()` (`authFromOidcToken()` in `sandbox/pool.ts`), because the SDK's own lookup depends on request context that a socket's message handlers don't have.

What changes on serverless, and is acceptable for now:
- Cache, rate limit and `MAX_ACTIVE_SCANS` are **per instance**. Add a Vercel Firewall rate-limit rule for `/stream`.
- Threat feeds: `npm run build:vercel` first downloads a snapshot (`npm run feeds:bake` → `data/feeds-baked/`, shipped with the function), so a cold instance has feeds immediately. Each instance then downloads fresh copies into `/tmp` at start and hourly, and lookups switch to those. If the build-time download fails the build continues, and lookups answer "unknown" (never "clean") until the runtime download lands. The snapshot goes stale after 7 days without a redeploy only if runtime downloads also keep failing.
- A WebSocket closes when the function reaches `maxDuration` (300 s); scans are capped at `SCAN_TIMEOUT_MS` (90 s).

After a new sandbox image push: update `SANDBOX_IMAGE` in the API project (team-scoped form above) and redeploy it.

`demo/sus-demo-site` / `demo/feedme-test-sites`: deploy publicly to deep-scan them (a cloud sandbox can't reach `localhost`).
