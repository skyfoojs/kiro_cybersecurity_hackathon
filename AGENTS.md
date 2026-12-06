# CLAUDE.md: QRSper

You are working on **QRSper**, a 7-hour hackathon project: a web app that scans QR codes **without opening them**, checks the URL (rules + threat-intel + an optional AI sandbox) and shows the page inside a **sandboxed screen in the app** so the user's device never touches it. Full spec: `docs/HANDOFF.md` (status in §18). Setup: `README.md`. Diagrams: `docs/diagrams/`. Read the spec before large changes.

## Repo map
- `apps/web`: Next.js (App Router) + Tailwind. A **mobile app UI** (phone-width shell, bars on both sides on desktop), QR decode, settings (localStorage), sandbox screen (canvas), verdict UI.
- `apps/api`: Node + TypeScript + Express + `ws`. Orchestrator, rules engine, sources, sandbox control, LLM, scoring.
- `apps/api/config/*.json`: **all rules, brands, blocklist and scoring config.** No database.
- `packages/shared`: zod schemas + TS types for every HTTP/WS contract and for settings. **Change contracts here first**, then update both apps.
- `sandbox/`: Playwright browser image for Vercel Sandbox (pushed to Vercel Container Registry) + `browser-server.ts`, which runs inside the microVM.
- `demo/sus-demo-site`: fictional "Bank Kenari" phishing test target (ports 5001/5002). Used by `npm run sandbox:test`.
- `demo/feedme-test-sites`: fictional FeedMe-style test sites: legit (`:5101`), rule-caught phish (`:5102`), LLM-only phish (`:5103`).
- `docs/`: spec, feed roadmap, diagrams. Update `docs/HANDOFF.md` when behaviour changes.

## Commands
- `npm install`: install all workspaces
- `npm run dev`: web (:3000) + api (:4000)
- `npm run demo`: demo phishing site
- `npm run typecheck`: must pass before you say you're done
- `npm run test -w @safe-qr/api`: the API tests (`node:test`). Run them too; `tsc` does not typecheck `apps/api/test`
- `npm run feeds:sync -w @safe-qr/api` / `feeds:status`: download and inspect the threat feeds
- `npm run sandbox:build` / `sandbox:test`: build the slim sandbox image locally (`linux/amd64`) and test it against the demo site
- `npm run sandbox:push`: push the image to Vercel Container Registry; prints the `SANDBOX_IMAGE=` value
- `npm run sandbox:smoke`: one real Vercel Sandbox end to end (boot, firewall, scan, cleanup)

## Conventions
- TypeScript strict everywhere. No `any`. Use `unknown` + zod at every boundary (HTTP body, WS message, JSON config, LLM output, localStorage, third-party API responses).
- Shared types come from `@safe-qr/shared`. Never redefine a contract locally.
- Rules: **definition in `config/rules.json`, logic in `src/rules/<id>.ts`**, registered in `src/rules/index.ts`. Never hard-code weights, thresholds, lists or user-facing text in code; read them from the rule's `params`/`label`.
- Sources: one file per source in `src/sources/`, each exporting `checkUrl(url): Promise<SourceResult>`.
- Config JSON is read-only at runtime and validated with zod at startup. Invalid config = crash on boot.
- No database, no ORM. State = in-memory `Map`s (sessions, cache) + optional append-only `data/scans.jsonl`.
- Frontend settings live in localStorage key `safeqr:settings` via `lib/settings.ts` (zod-validated, try/catch, defaults on failure). Use the `useSettings` hook; don't touch localStorage elsewhere.
- User-facing text supports `en` and `bm`.
- **UI is always a mobile app, even on a laptop.** Every page renders inside `AppShell`: a centred column `max-w-[430px] min-h-dvh` on a dark full-screen background (the side bars). Design single-column and mobile-first only; never add desktop breakpoints that widen the layout or add side panels. Sheets, toasts and modals open **inside the shell**, not across the full window. Use `100dvh` and safe-area insets. Test at 390px wide and on a 1440px laptop (it should look identical, just with bars).
- **Look and feel** comes from the Figma file (light cream app, Lora headings, Poppins body, terracotta accent, green/amber/red verdict tints). Tokens live in `apps/web/app/globals.css` (`@theme`: `cream`, `card`, `ink`, `muted`, `line`, `accent`, `safe`, `warn`, `bad`). Use those classes, not raw slate/emerald colours. Screens use `Screen` (scrolling body + bottom action area).
- Keep files small and boring. This is a hackathon: prefer working over clever.

## 🔒 Security invariants: NEVER break these
1. **The LLM never decides safety.** It only returns the `LlmExtract` fact schema. It never outputs a risk level, and its signals can only ADD points in scoring. The validator (a second, non-Claude model) can only REDUCE the points of Claude's own facts, never rule or feed points.
2. **Fail closed.** Timeout, error or invalid output → "unknown"/"suspicious", never "clean"/"safe".
3. **Unknown ≠ safe.** Missing data never lowers a score. Deep Scan off → verdict mode is `"quick"` and labelled as such.
4. **The suspicious URL is never loaded in the user's browser.** The web app only draws JPEG frames on a `<canvas>` in `SandboxScreen`: no iframe, no `window.open`, no `<a href>` except the "Open link" button on the result screen. That button is always offered, but on any verdict other than safe it is red and labelled "(unsafe)", and it only works when the user taps it.
5. **QR output is a plain string.** Only `http(s)` goes to the API; `WIFI:`, `sms:`, `tel:`, `intent:` etc. show a warning.
6. **SSRF:** block private/loopback/link-local/metadata IPs at DNS-resolve time, before the scan **and** on every request inside the sandbox. `DEMO_ALLOW_HOSTS` is a dev-only bypass.
7. **Secrets only in the API process.** Never in `apps/web`, never in `NEXT_PUBLIC_*`, never in sandboxes, never in localStorage.
8. **Sandboxes are throwaway Vercel Sandbox microVMs** created with hard-coded options (see HANDOFF §7.3): `persistent: false`, no env/secrets, no exposed ports, firewall denies private ranges, always stopped after the scan. The URL goes in over stdin as zod-validated JSON, followed only by the read-only agent-loop actions (`scroll`, `screenshot`, `find_inputs`) and `done`; the sandbox answers with JSON lines on stdout that the API zod-validates and size-caps line by line. Never add a goto, click or type action. Never build shell commands or command arguments from user input.
9. **Untrusted page content** goes to the LLM wrapped in `<untrusted_page>` and visible-only. Hidden text and injection attempts are evidence (R-HIDDEN, R-INJECT).
10. **Render untrusted text as text.** Never `dangerouslySetInnerHTML` for page text, LLM output or source details.
11. The only client inputs the API accepts are `{ url, deepScan }` (the first WebSocket message) and, in interactive mode, `tap`/`scroll`. All are zod-validated and rate-limited.

If a task seems to need breaking one of these, stop and ask.

## Pipeline (api)
`WS /stream`, first message `{ type: 'scan', url, deepScan }` → validate → rate limit → cache check → **redirect walk + gate** (R-SCHEME / R-PRIV, SSRF at every hop; a hit = blocked, stop) → run **R1 ∥ S** (always) and, if `deepScan`, **sandbox → R2 page facts → Claude extract → validator review** → `scoring.ts` (from `scoring.json`) → `verdict` event. Stream every intermediate result over WS as it arrives.

## Testing
- Use `demo/feedme-test-sites` (set `DEMO_ALLOW_HOSTS`, see the README). Expected: `:5101` → ✅; `:5102` (raw IP, `/go/claim`) → caught by rules and the blocklist, at least ⚠️ in quick mode; `:5103` → passes every rule, only Claude's facts catch it (deep scan only).
- When you add a rule, add a case for it to the demo site, or note in the PR which sample triggers it.
- Never test against real third-party phishing sites or real brands.

## Don't
- Don't add a database, auth system, or state library unless asked.
- Don't add new dependencies without saying why.
- Don't let the LLM call free-form `goto` or type into pages.
- Don't clone real brands' pages for testing.
