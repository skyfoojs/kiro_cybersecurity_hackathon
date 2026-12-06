# SafeQR: scan first, open later

A web app that scans QR codes **without opening them**. It decodes the code in the browser, checks the URL with rules, threat-intel feeds and an optional AI sandbox, and shows the page inside a sandboxed screen in the app, so your phone never touches the site.

It always renders as a phone-width app, even on a laptop (dark bars on both sides).

## Status

| Works now | Not yet |
|---|---|
| QR decode, redirect walk, SSRF gate, all R1 rules, threat feeds, scoring, WebSocket streaming. **Quick scan runs end to end.** | **Deep Scan.** The sandbox (browser container, live view, page facts) is being built separately. Until it lands, every scan is a quick scan and the app says so. |
| R2 page rules, Claude fact extraction, second-model validator: written and unit-tested | These have never run on a real page, and the LLM needs API keys (below) |
| | VirusTotal, Google Safe Browsing and URLhaus sources are stubs (they answer "unknown") |

Details: [docs/HANDOFF.md](docs/HANDOFF.md) §18.

## Requirements

- **Node.js 24** and npm (the repo uses npm workspaces). Tested on Node 24.
- **Docker**, only to build the sandbox image for Deep Scan. Not needed for quick scans.
- API keys are all **optional** (see [Configuration](#configuration)).

## Setup

```bash
git clone <repo-url> safe-qr
cd safe-qr
npm install
```

Create your environment file (the API reads `.env` in the repo root):

```bash
cp .env.example .env          # Windows (cmd): copy .env.example .env
```

Download the threat feeds once (optional but recommended; the API also does this at startup and hourly):

```bash
npm run feeds:sync -w @safe-qr/api
npm run feeds:status -w @safe-qr/api      # shows when each feed was fetched
```

Start the web app and the API together:

```bash
npm run dev
```

- Web: <http://localhost:3000>
- API: <http://localhost:4000>, health check at <http://localhost:4000/health> (`{"ok":true,"sandboxAvailable":false,"rulesLoaded":18}` until the sandbox exists)

## Configuration

Everything is optional. With an empty `.env`, quick scans work using the rules, the downloaded feeds and the local blocklist.

| Variable | Purpose | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude fact extraction (Deep Scan only). Unset = LLM step skipped | none |
| `ANTHROPIC_MODEL` | Model for Claude | `claude-sonnet-5-5` |
| `LLM_TIMEOUT_MS`, `LLM_AGENT_MAX_STEPS` | Per-call timeout; max look-around steps | `20000`, `4` |
| `VALIDATOR_API_KEY` | Second, **non-Claude** model that reviews Claude's facts. Unset = no review | none |
| `VALIDATOR_BASE_URL`, `VALIDATOR_MODEL`, `VALIDATOR_TIMEOUT_MS` | Any OpenAI-compatible chat-completions endpoint | `https://api.openai.com/v1`, `gpt-4o-mini`, `15000` |
| `VIRUSTOTAL_API_KEY`, `GSB_API_KEY`, `URLSCAN_API_KEY` | Reserved for the source stubs | none |
| `PORT`, `WEB_ORIGIN` | API port; the one web origin allowed by CORS | `4000`, `http://localhost:3000` |
| `MAX_ACTIVE_SCANS`, `SCAN_TIMEOUT_MS`, `SOURCE_TIMEOUT_MS` | Concurrency and timeouts | `5`, `60000`, `5000` |
| `DEMO_ALLOW_HOSTS` | **Dev only.** Hosts that bypass the SSRF guard (for the demo sites) | empty |

Secrets live only in the API process. Never put them in `apps/web`, `NEXT_PUBLIC_*` variables or the sandbox. The web app only needs `NEXT_PUBLIC_WS_URL` if the API is not on `ws://localhost:4000` (put it in `apps/web/.env.local`). Live: web https://kiro-cybersecurity-hackathon.vercel.app, API https://kiro-cybersecurity-hackathon-api.vercel.app (see `docs/HANDOFF.md` §19).

Rules, brands, blocklist and scoring are plain JSON in [apps/api/config/](apps/api/config/). They are validated at startup, and an invalid file stops the server from booting.

## Try it with the demo sites

`demo/feedme-test-sites` serves three look-alike menu pages (fictional, local only):

| Port | Site | Expected quick-scan result |
|---|---|---|
| `:5101` | legit | ✅ Safe |
| `:5102` | phish (raw IP, redirects, credential form, hidden text, `.apk`) | ⚠️ Suspicious from rules alone in quick mode. With the sandbox, the page rules should push it to 🚨 (not yet verified) |
| `:5103` | phish with clean HTML | ✅ in quick mode **by design**: only Claude's facts (Deep Scan) catch the scam wording |

1. Allow the demo hosts in `.env` (the SSRF guard correctly blocks localhost otherwise):

   ```
   DEMO_ALLOW_HOSTS=localhost:5101,127.0.0.1:5102,localhost:5103
   ```

2. Install and start the sites, in a second terminal:

   ```bash
   npm --prefix demo/feedme-test-sites install
   npm --prefix demo/feedme-test-sites start
   ```

   > The root `npm run demo` script still points at an old folder name (`demo/sus-demo-site`), so use the command above for now.

3. Generate QR codes to scan (written to `demo/feedme-test-sites/qr/`). For a phone on the same Wi-Fi, use your laptop's LAN address:

   ```bash
   npm --prefix demo/feedme-test-sites run qr
   HOST=192.168.1.20 IP=192.168.1.20 npm --prefix demo/feedme-test-sites run qr     # example
   ```

4. Open the web app, scan or upload a QR, or paste a link.

The demo sites are fictional. Never test against real phishing sites or real brands.

## Running the checks

```bash
npm run typecheck                  # all workspaces
npm run test -w @safe-qr/api       # API tests (node:test, no extra dependencies)
```

`tsc` does not cover `apps/api/test`, so run the tests as well as the typecheck.

## Threat feeds

The API checks every URL (and every redirect hop) against feeds stored as local JSON in `apps/api/data/feeds/`. There is no network call at scan time, and no database.

```bash
npm run feeds:sync   -w @safe-qr/api                       # download what is due
npm run feeds:sync   -w @safe-qr/api -- --force            # download everything now
npm run feeds:sync   -w @safe-qr/api -- --source phishunt  # one source
npm run feeds:status -w @safe-qr/api
```

A failed download never overwrites the last good file. A missing or stale (over 7 days) feed counts as "unknown", never "clean".

**Demo with Wi-Fi off:** before the code freeze run `npm run feeds:sync -w @safe-qr/api -- --force`, and commit the resulting `apps/api/data/feeds/*.json` (remove `apps/api/data/` from `.gitignore` for that commit).

**Credits and licences:** data from [phishunt.io](https://phishunt.io) (CC0, credit requested). OpenPhish community feed is for **non-commercial use** only. The one JSON shape every feed is normalised to is described in [docs/feeds-roadmap.md](docs/feeds-roadmap.md).

## Sandbox (Deep Scan)

The sandbox is a throwaway, hardened Playwright container per scan. It is being built separately and is **not connected yet**, so `/health` reports `sandboxAvailable: false` and scans fall back to quick mode with a notice.

When it lands:

```bash
npm run sandbox:build          # builds safeqr-sandbox:latest (needs Docker)
```

The API talks to Docker; the sandbox never gets the Docker socket or any secrets. Hardening details are in [docs/HANDOFF.md](docs/HANDOFF.md) §7.3.

## Project layout

```
apps/web         Next.js mobile-app UI (QR decode, settings, sandbox canvas, verdict)
apps/api         Express + ws API: pipeline, rules, sources, feeds, LLM, scoring
  config/        rules, brands, blocklist, scoring, demo feed (JSON)
  data/          generated feeds (gitignored)
  test/          node:test suites
packages/shared  zod schemas and types for every HTTP/WS contract and for settings
sandbox          Playwright container image
demo             fictional test sites and QR generator
docs             spec, diagrams, feed roadmap
```

## Documentation

| | |
|---|---|
| [docs/HANDOFF.md](docs/HANDOFF.md) | The spec: architecture, rules, scoring, LLM design, API contract, status |
| [docs/diagrams/](docs/diagrams/) | Swimlane diagrams: system overview, rule-based, LLM-based (SVG) |
| [docs/feeds-roadmap.md](docs/feeds-roadmap.md) | Threat-feed design, plus the two extra R1 rules, with findings |
| [AGENTS.md](AGENTS.md) | Conventions and the security invariants every change must keep |

## Security in one paragraph

The suspicious page is never loaded in your browser: the app only draws images of it on a canvas. The LLM only returns facts, never a verdict, and can only add points. A second model can only remove points from Claude's own facts. Timeouts and errors fail toward "suspicious", never "safe", and missing data never counts as safe. Private and internal addresses are blocked at every redirect hop. The full list is in [AGENTS.md](AGENTS.md).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `This link cannot be scanned` for a localhost demo URL | Add the host to `DEMO_ALLOW_HOSTS` (with port, e.g. `localhost:5101`) and restart the API |
| Every scan says "Deep scan unavailable, quick check only" | Expected until the sandbox is merged |
| `Not listed in …` is missing and the feed answer is "unknown" | Run `npm run feeds:sync -w @safe-qr/api`; check `feeds:status` |
| `../../.env not found` in the API log | Harmless. Create `.env` from `.env.example` if you want keys |
| Browser blocks the API (CORS) | `WEB_ORIGIN` must equal the exact origin of the web app |
| `Too many scans` (429) | The limit is 5 scans per minute per IP |
