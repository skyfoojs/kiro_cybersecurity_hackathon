# Threat-feed ingestion (JSON storage, no database)

> **Status: implemented (Phases 1 to 6), with the deviations listed under "Findings" at the bottom.** This file stays as the design reference for the feed layer. For setup and commands see the repo-root `README.md`.
>
> For Claude Code. Read this whole file, then work through the phases in order.
> Context: [`HANDOFF.md`](HANDOFF.md) (Safe QR Scanner). This roadmap implements the **S: third-party sources** layer, specifically the *downloadable list* sources, stored as JSON files.

---

## 0. Goal

After the rules engine (R) runs, check the scanned URL against locally stored lists of known-bad URLs from third-party feeds.

- Download each feed on a schedule (and on demand), **normalise it to one shared JSON shape**, and save it to disk.
- Look URLs up from memory (indexed from the JSON files). No network call at scan time, so it works offline for the demo.
- **No database.** JSON files only.

## 1. Decisions already made (do not re-open)

| Topic | Decision |
|---|---|
| Storage | One JSON file per source in `apps/api/data/feeds/` |
| Structure | **Identical envelope and entry shape for every source** (section 3) |
| Sources for the hackathon | `phishunt` and `openphish` (no key needed). `urlhaus` is an optional third (needs a free key). |
| Extra rules | Phase 6 adds two cheap R1 rules: `R-CERTMISMATCH` (+2) and `R-FREEHOST` (+1). ASN, geo and hosting-reputation rules are deliberately left out for now. |
| Not in this roadmap | VirusTotal, urlscan.io, Cloudflare Radar (per-URL lookups, not lists). Google Safe Browsing (hash prefixes, live lookup). They can be added later behind the same `checkUrl()` interface. |
| Language | TypeScript (Node 20+), `zod` for validation, native `fetch` |
| Tests | `vitest` (add as a dev dependency if the repo has no test runner) |
| Unknown is never safe | A missing, stale or unparsable feed returns `unknown`, never `clean` |

## 2. Source reference

> These endpoints come from each provider's docs. **They have not been fetched from this repo.** Phase 1 verifies each one before any parser is written. If an endpoint or field differs from this table, trust the real response and update this file.

| Source id | Download URL | Format | Provider refresh | Our `minIntervalMs` | Key | Category |
|---|---|---|---|---|---|---|
| `phishunt` | `https://phishunt.io/feed.json` | JSON, flat array | hourly | 3_600_000 | none | `phishing` |
| `openphish` | `https://openphish.com/feed.txt` | text, one URL per line | every 12 hours | 43_200_000 | none | `phishing` |
| `urlhaus` (optional) | `https://urlhaus-api.abuse.ch/v2/files/exports/<AUTH_KEY>/recent.csv` | CSV, `#` comment lines | every 5 minutes | 300_000 | `URLHAUS_AUTH_KEY` | `malware` |

Known fields of a `phishunt` JSON row: `url`, `domain`, `company`, `uuid`, `first_seen`, `date`, `ip`, `country`, `asn`, `org`, `cert`, `malicious_google`, `malicious_openphish`, `malicious_phishtank`, `malicious_tweetfeed`, `malicious_urlscan`, `score` (0 to 100), `verdict`, `top_signals`.

Usage rules to respect:
- **phishunt:** set a descriptive `User-Agent` (for example `safe-qr-hackathon/0.1`). Bare library user agents can get a 403. Data is CC0 and the site asks for credit, so put "Data: phishunt.io" in the README.
- **openphish community feed:** non-commercial use only. Note this in the README.
- **urlhaus:** do not fetch more often than every 5 minutes. Auth key goes in the URL path. Never log the key.

## 3. Shared JSON shape (the contract)

Every source writes `apps/api/data/feeds/<sourceId>.json` in exactly this shape. **Every field is always present.** Use `null` when a value is unknown. Never omit a key, and never add source-specific keys at the top level or on entries.

```jsonc
{
  "schemaVersion": 1,
  "source": "phishunt",                 // sourceId
  "category": "phishing",               // "phishing" | "malware"
  "upstreamUrl": "https://phishunt.io/feed.json",   // never include secrets
  "license": "CC0-1.0",                 // free text, e.g. "non-commercial"
  "fetchedAt": "2026-12-06T03:00:00.000Z",          // when we downloaded it (ISO 8601 UTC)
  "count": 376,                         // must equal entries.length
  "entries": [
    {
      "url": "https://evil.example/login",          // as published
      "urlNorm": "https://evil.example/login",      // normalised, see 3.1 (lookup key)
      "host": "evil.example",                       // lowercase, punycode as given by the URL API
      "brand": "Maybank",                           // string | null
      "score": 92,                                  // integer 0 to 100 | null
      "firstSeen": "2026-12-05T21:00:00.000Z"       // ISO 8601 UTC | null
    }
  ]
}
```

Entry field rules:

| Field | Type | Rule |
|---|---|---|
| `url` | string | Original URL, trimmed. Must parse with `new URL()` and be `http:` or `https:`, otherwise drop the row. |
| `urlNorm` | string | Output of `normalizeUrl(url)` (3.1). |
| `host` | string | `new URL(url).hostname`, lowercase. |
| `brand` | string \| null | phishunt `company`. `null` for other sources. |
| `score` | integer \| null | phishunt `score`, rounded and clamped to 0..100. `null` for other sources. |
| `firstSeen` | string \| null | Parsed to ISO UTC. `null` if missing or invalid. |

Rules for the file:
- `entries` is de-duplicated by `urlNorm` (keep the earliest `firstSeen`).
- `entries` is sorted by `urlNorm` so diffs stay small.
- `count === entries.length`.
- The envelope is validated with one `zod` schema (`FeedFileSchema`) **before writing and after reading**. A file that fails validation is treated as missing.

### 3.1 `normalizeUrl(url)`

Shared by ingestion and lookup. It must be pure and unit-tested.

1. Parse with `new URL()`.
2. Lowercase scheme and host (the URL API already does this).
3. Drop the fragment (`#...`).
4. Drop default ports (`:80` for http, `:443` for https).
5. Strip a trailing `/` from the path unless the path is just `/`. Then, if the path is `/` and there is no query, output without the trailing slash.
6. Keep the query string as is. Do not sort or strip parameters.
7. Do not follow redirects or resolve DNS.

## 4. Target file layout

```
apps/api/
├── data/
│   └── feeds/
│       ├── .gitignore            # ignores downloaded *.json; keeps local.json + fixtures
│       ├── local.json            # hand-written demo entries (same shape, source: "local")
│       ├── phishunt.json         # generated
│       └── openphish.json        # generated
├── src/sources/
│   ├── feeds/
│   │   ├── types.ts              # FeedEntry, FeedFile, FeedFileSchema (zod)
│   │   ├── normalize.ts          # normalizeUrl(), hostOf()
│   │   ├── config.ts             # per-source config (url, minIntervalMs, category, license)
│   │   ├── fetch.ts              # fetchText() with timeout, UA, size cap, no redirects off-host
│   │   ├── storage.ts            # readFeed(), writeFeedAtomic()
│   │   ├── parsers/
│   │   │   ├── phishunt.ts       # raw JSON -> FeedEntry[]
│   │   │   ├── openphish.ts      # raw text -> FeedEntry[]
│   │   │   └── urlhaus.ts        # raw CSV  -> FeedEntry[]  (optional)
│   │   ├── sync.ts               # syncSource(id), syncAll(); respects minIntervalMs
│   │   ├── index.ts              # in-memory index, lookup(urlNorm | host)
│   │   └── cli.ts                # `npm run feeds:sync [-- --source phishunt --force]`
│   ├── feedSource.ts             # implements checkUrl(url): Promise<SourceResult>
│   └── local.ts                  # (from HANDOFF) can now just read local.json via the same index
├── test/feeds/
│   ├── fixtures/                 # small real samples saved in Phase 1
│   └── *.test.ts
```

Match the repo's existing conventions (module system, lint rules, import style) if they differ from the above. Inspect `apps/api` first.

## 5. Lookup behaviour (`checkUrl`)

Implements the shared interface from HANDOFF section 4.2: `checkUrl(url): Promise<SourceResult>`.

Inputs: the **final URL and every redirect hop** (the orchestrator calls this per hop, or passes the list. Keep the function per-URL and let the caller loop).

Matching, in order:
1. **Exact:** `normalizeUrl(url)` is in the `urlNorm` index.
2. **Host:** `host` is in the host index. This is a weaker signal because phishing kits rotate paths on one host.

Result mapping (one result per feed source, or one merged result with per-source detail, as the existing `SourceResult` type allows):

| Situation | `status` | `detail` example |
|---|---|---|
| Exact match in any fresh feed | `malicious` | `Exact match in phishunt (brand: Maybank, score 92)` |
| Host-only match | `suspicious` | `Host listed in openphish (different path)` |
| No match, feed loaded and fresh | `clean` | `Not listed in phishunt, openphish` (**scoring must not subtract points for this**) |
| Feed file missing, invalid, or older than `staleAfterMs` (default 7 days) | `unknown` | `phishunt feed unavailable` |

Scoring integration (do not change `scoring.ts` weights in this task, only expose the data): exact match sets `knownMalicious`. Host-only match counts as `suspicious`. This feeds the existing hard-override and +2 rules in HANDOFF section 5.

Performance: build `Map<string, FeedEntry[]>` for `urlNorm` and `host` once at startup. Reload a source when its file `mtime` changes (check at most once per 30 seconds). Lookups must be synchronous in-memory (well under 1 ms).

## 6. Phases

Work in order. **Commit after each phase** with a message like `feeds: phase 2 parsers`. After each phase, run the checks listed and fix failures before moving on. Keep changes inside `apps/api` plus `package.json` and README additions unless something else must change. If it does, say so in the commit message.

### Phase 1: Verify the sources (about 15 min)

- [ ] Inspect `apps/api` (module system, existing `sources/` interface, `SourceResult` type, test runner, lint config). Note anything that conflicts with section 4.
- [ ] For each source, `curl` the download URL with a descriptive User-Agent. Save the **first ~50 rows** as a fixture in `test/feeds/fixtures/` (`phishunt.sample.json`, `openphish.sample.txt`, `urlhaus.sample.csv`).
- [ ] Compare real field names against section 2. Write any differences into a short "Findings" section at the bottom of this file.
- [ ] If a download fails (403, 404, network blocked), try again with a browser-like `Accept` header and a descriptive UA. If it still fails, **stop and report it**. Do not invent a fixture.
- [ ] URLhaus: skip if `URLHAUS_AUTH_KEY` is not set. Mark Phase 2's URLhaus items as skipped.

Done when: fixtures exist for every reachable source and Findings is filled in.

### Phase 2: Types, normaliser, parsers (about 45 min)

- [ ] `types.ts`: `FeedEntry`, `FeedFile`, and `FeedFileSchema` per section 3 (strict: reject unknown keys).
- [ ] `normalize.ts`: `normalizeUrl`, `hostOf`, per 3.1.
- [ ] `parsers/phishunt.ts`, `parsers/openphish.ts` (and `urlhaus.ts` if key available). Each parser:
  - takes the raw response body (string) and returns `FeedEntry[]`
  - drops invalid rows (bad URL, non-http(s)) and counts them
  - never throws on a single bad row, but throws on a structurally wrong body (for example not an array)
- [ ] A shared `buildFeedFile(sourceId, entries, meta)` that de-dupes, sorts, fills `count`, and validates with `FeedFileSchema`.
- [ ] Tests against the fixtures:
  - every parser output passes `FeedFileSchema`
  - **cross-source consistency test:** build a file from each fixture and assert all of them have the same set of top-level keys and the same entry keys, in the same order
  - `normalizeUrl` cases: uppercase host, fragment, default port, trailing slash, query kept, `javascript:` rejected

Done when: `npm test` passes and the consistency test proves identical structure across sources.

### Phase 3: Fetch, storage, sync (about 45 min)

- [ ] `fetch.ts`: `fetchText(url, { timeoutMs: 15000, maxBytes: 50 * 1024 * 1024 })` with the User-Agent. Reject responses over the size cap. Only follow redirects to the same registrable host.
- [ ] `storage.ts`: `writeFeedAtomic(file)` writes to `<name>.json.tmp` then renames. `readFeed(id)` reads and validates, returning `null` on any failure.
- [ ] `sync.ts`:
  - `syncSource(id, { force })`: skip if the existing file's `fetchedAt` is newer than `minIntervalMs` (unless `force`). Download, parse, build, write.
  - On any failure, **keep the previous file untouched**. Never write an empty file. If the new `count` is under 10 percent of the previous `count` (and the previous had at least 100), refuse to overwrite and log a warning.
  - `syncAll()` runs sources with `Promise.allSettled`. One failure must not stop the others.
- [ ] `cli.ts` plus npm script `feeds:sync` (`--source <id>`, `--force`). Print one summary line per source: rows kept, rows dropped, file path.
- [ ] Add `apps/api/data/feeds/.gitignore` so generated feed JSON is ignored but `local.json` is kept.
- [ ] Tests with a mocked `fetch`: success, HTTP error, timeout, oversized body, malformed body, "too small" safeguard, min-interval skip.

Done when: `npm run feeds:sync` produces `phishunt.json` and `openphish.json` that pass `FeedFileSchema`, and a failed sync leaves the previous file intact.

### Phase 4: Index and `checkUrl` (about 40 min)

- [ ] `index.ts`: load all feed files from `data/feeds/` (including `local.json`), build the two maps, reload on `mtime` change (max once per 30 s). Expose `lookup(url)` returning exact and host matches with their source ids.
- [ ] `feedSource.ts`: `checkUrl()` per section 5, returning the repo's existing `SourceResult` shape. Respect `staleAfterMs`.
- [ ] `local.json`: create it in the same shape (`source: "local"`) with the demo phishing host from HANDOFF section 12 (`bankkenari-secure-verify.test`) and the 4-hop QR entry URL. This makes the demo show a hit offline.
- [ ] Register the feed source with the existing source runner (the same place that runs `Promise.allSettled` with timeouts) without breaking it. Lookups are in-memory, so use the same ~5 s timeout wrapper for consistency.
- [ ] Tests:
  - exact match, host-only match, miss, stale feed returns `unknown`, missing file returns `unknown`
  - trailing slash, uppercase host, fragment variants all match the same entry
  - the demo phishing URL hits via `local.json`

Done when: scanning the demo QR URL returns a `malicious` result from the feed source with no network access.

### Phase 5: Scheduling, docs, demo safety (about 25 min)

- [ ] Run `syncAll()` once at API startup (non-blocking, errors logged) and then every hour via `setInterval`. The per-source `minIntervalMs` still decides whether a download actually happens.
- [ ] README section: what each feed is, licences and credit ("Data: phishunt.io", OpenPhish non-commercial), `npm run feeds:sync`, and the JSON shape.
- [ ] Add `feeds:status` npm script: prints each source's `fetchedAt`, `count`, and whether it is stale.
- [ ] **Demo freeze helper:** document in the README that before the freeze the team should run `npm run feeds:sync -- --force` once and commit the resulting JSON (remove those two lines from `.gitignore` for that commit) so the demo works with Wi-Fi off.
- [ ] Final check: run the full test suite, then run the API and scan a known-listed URL taken from `phishunt.json` and an unlisted URL (`https://example.com`), and confirm `malicious` and `clean` respectively.

Done when: all of section 8 is true.

### Phase 6: Two cheap R1 rules, `R-CERTMISMATCH` and `R-FREEHOST` (about 30 min)

These are rules-engine additions, not feed work. Do them **after** Phases 1 to 5 pass. They follow the existing rule convention in `apps/api/src/rules/`: one file per rule, each returning `{ id, hit, weight, detail }`. Inspect an existing rule (for example `R-TLS`) first and copy its signature, how it receives the URL/hop, and how it is registered. `scoring.ts` already sums rule weights, so **do not edit `scoring.ts`**.

**`R-CERTMISMATCH`** (weight +2)
- Hit when the server's TLS certificate does not cover the hostname being visited.
- Use `tls.connect({ host: <validated IP>, port: 443, servername: <hostname>, rejectUnauthorized: false, timeout: 5000 })`, read `getPeerCertificate()`, then call `tls.checkServerIdentity(hostname, cert)`. A returned `Error` means mismatch.
- **Connect to the IP that `R-PRIV` already validated, never re-resolve the hostname.** Otherwise a DNS change between checks can bypass the SSRF guard. Port 443 only.
- If there is no TLS, the connection fails, or it times out: `hit: false` with a detail such as `"No certificate to check"`. `R-TLS` already scores the missing TLS, so do not double count.
- Reuse the certificate that `R-TLS` already fetches. If `R-TLS` has its own `tls.connect`, extract a small shared helper (for example `getPeerCert(host, ip)`, cached per scan) rather than opening two connections to the same host.
- Detail text example: `Certificate is issued for other names (shop.example), not pay-secure.example`. Truncate to 120 characters and render it as plain text only.

**`R-FREEHOST`** (weight +1)
- Hit when the hostname is a **subdomain** of a free-hosting or tunnel platform. The bare platform domain itself does not hit.
- Matching: lowercase host; hit if `host !== suffix && host.endsWith('.' + suffix)` for any suffix in the list.
- The list lives in `apps/api/src/rules/data/freeHosts.json`, in the same JSON style as the feeds:

  ```jsonc
  {
    "schemaVersion": 1,
    "updatedAt": "2026-12-06",
    "suffixes": [
      "pages.dev", "workers.dev", "r2.dev", "github.io", "gitlab.io",
      "netlify.app", "vercel.app", "web.app", "firebaseapp.com",
      "herokuapp.com", "onrender.com", "glitch.me", "replit.app", "repl.co",
      "blogspot.com", "wordpress.com", "weebly.com", "wixsite.com",
      "000webhostapp.com", "duckdns.org", "ngrok.io", "ngrok-free.app",
      "trycloudflare.com"
    ]
  }
  ```

  Validate the file with `zod` on load. If it is missing or invalid, the rule returns `hit: false` and logs a warning (it must never crash a scan).
- Detail text example: `Hosted on a free subdomain service (pages.dev)`.
- Keep the weight at +1. Plenty of legitimate sites use these platforms, so this is context, not proof.
- Note in a code comment: on a free-host subdomain, `R-AGE` measures the platform's domain age, not the attacker's, so a "not new" result there is not reassurance.

**Docs:** add these two rows to the `HANDOFF.md` section 4.1 rule table (this is the one allowed edit to that file):

| ID | Rule | Phase | How | Weight |
|---|---|---|---|---|
| R-CERTMISMATCH | TLS certificate does not cover the visited hostname | R1 | `tls.checkServerIdentity` on the peer cert | +2 |
| R-FREEHOST | Subdomain of a free-hosting or tunnel platform | R1 | suffix list (`freeHosts.json`) | +1 |

**Tests:**
- `R-FREEHOST`: `evil.pages.dev` hits; `pages.dev` alone does not; `notpages.dev` does not (suffix must follow a dot); uppercase host hits; unrelated host does not; a missing list file returns `hit: false`.
- `R-CERTMISMATCH`: unit-test the mismatch decision with a mocked certificate object (matching SAN, non-matching SAN, wildcard match, wildcard non-match). Add one local integration test using a self-signed cert for a different name on `127.0.0.1` and assert it hits.
- Demo safety: the demo hosts (`localhost`, `*.test`) have no valid public TLS, so both rules must return `hit: false` for them without errors or delays beyond the 5 s timeout. Confirm the demo phishing URL's score and verdict are unchanged.

Done when: both rules are registered, appear in the `rule` events streamed for a scan, and the demo scan result is unchanged.

## 7. Guardrails

- Never fetch or open the URLs found **inside** the feeds. They are malicious. Only store them as strings.
- Never log the URLhaus key, and never write it into any JSON file (`upstreamUrl` uses the placeholder form with `<AUTH_KEY>` removed).
- Treat all feed content as untrusted text: validate, do not `eval`, do not render as HTML anywhere.
- Do not add a database, ORM or native dependency.
- Do not edit `HANDOFF.md` (except the two table rows in Phase 6), `scoring.ts`, or any existing rule. Phase 6 may add new rule files and, if needed, extract a shared cert helper from `R-TLS` without changing its behaviour.
- If a phase turns out to need a decision not covered here, make the simplest choice, note it under "Findings", and continue.

## 8. Definition of done

- [ ] `apps/api/data/feeds/phishunt.json` and `openphish.json` exist, pass `FeedFileSchema`, and have **identical key structure** (proved by a test).
- [ ] Optional: `urlhaus.json` too, if a key was available.
- [ ] `npm run feeds:sync` and `npm run feeds:status` work.
- [ ] A failed or partial download never destroys the last good file.
- [ ] `checkUrl()` returns `malicious` (exact), `suspicious` (host only), `clean` (miss on a fresh feed), or `unknown` (missing, invalid or stale feed).
- [ ] The demo phishing URL is detected offline via `local.json`.
- [ ] `R-CERTMISMATCH` and `R-FREEHOST` are registered, tested, and documented in the HANDOFF rule table. The demo scan's verdict is unchanged.
- [ ] Tests pass. README documents licences and usage.

## Findings

**Verified against the live endpoints (2026-12-06)**
- `phishunt` (`https://phishunt.io/feed.json`) works as documented: a flat JSON array, 800 rows, 0 rows dropped. The parser reads `url`, `company`, `score` and `first_seen`.
- `openphish`: `https://openphish.com/feed.txt` now answers **302 to `https://raw.githubusercontent.com/openphish/public_feed/refs/heads/main/feed.txt`**, which is a different host, so the same-host redirect rule refused it. The source now points directly at the GitHub URL (298 rows, 0 dropped).
- Phase 1 fixtures (`test/feeds/fixtures/`) were **not** saved. The parser tests use small inline samples instead.

**Deviations from this document**
- **Local demo feed** lives at `apps/api/config/local-feed.json`, not `data/feeds/local.json`, because `apps/api/data/` is gitignored and the demo needs it committed.
- **Entry `host` includes a non-default port** (`localhost:5002`), not just the hostname. Otherwise a `localhost` entry would flag every other local site, including the safe demo.
- **File layout:** parsers are one file (`parsers.ts`), per-source settings are in `sources.ts`, and `feedSource.ts` sits next to the other sources. There is no `config.ts` or `fetch.ts`; the fetcher is in `sync.ts`.
- **Tests** use `node:test` through `tsx` (`npm run test -w @safe-qr/api`), not vitest, to avoid a new dependency.
- **URLhaus** is not implemented (it needs a key). The live URLhaus source in `sources/urlhaus.ts` is still a stub.
- **`checkUrl` returns one merged result** named `feeds`. "Clean" requires at least one fresh *downloaded* feed; the local demo list never counts as one, so with no downloads the answer is `unknown`.
- **Per-hop lookups:** in-memory sources (`blocklist`, `feeds`) run on every hop; third-party APIs run only on the input URL and the first few new hosts.
- **Phase 6:** the `R-CERTMISMATCH` self-signed integration test is not written. The decision logic is tested with mock certificates (matching SAN, non-matching SAN, wildcard match and non-match).
- **Weights:** `R-TLS` and `R-HOPS` became tiered (+1 / +2) in `rules.json`; the roadmap's "do not edit existing rules" guardrail was relaxed for that and for implementing `R-TLS`, which was a stub.
