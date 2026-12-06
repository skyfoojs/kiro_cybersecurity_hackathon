# QRSper: 4-minute pitch

**Format:** 7 slides, about 1:25 of talking, then **2:30 of live demo** (three QR scans), then a 5-second close into the Questions slide.

**Deck:** the Canva design "QRSper · Pitch deck" (edit: https://www.canva.com/d/143sfqWxLNrORbq, view: https://www.canva.com/d/5qWH7lM6_5XjUqb). Present from Canva, and download a PDF as an offline backup. Fonts in Canva are the default; switch headings to Lora and body to Poppins by hand if you want to match the Figma file exactly. Replace the `[Team name]` placeholder on slide 1.

**Look and feel:** colours and type come from the Figma file (warm cream `#faf9f5`, ink `#141413`, terracotta `#d97757`, Lora headings, Poppins body, and the green / amber / red verdict tints). The product name is **QRSper**, matching the Figma frames.

---

## Timeline

| Time | Slide | Say |
|---|---|---|
| 0:00 – 0:15 | **1 · Intro** | "Hi, we're [team]. This is **QRSper**: check before you open." |
| 0:15 – 0:35 | **2 · Problem** | "A QR code is a link you can't read, and your camera opens it instantly. Parking meters, menus, parcel slips. Security tools tell you to paste the URL into VirusTotal first. Nobody does that at a parking meter, and the damage happens the moment the page loads." |
| 0:35 – 0:55 | **3 · Solution** | "QRSper is the scanner. It decodes the QR on your device, checks the link three ways (rules, threat feeds, an AI sandbox) and gives one clear verdict in English or BM. **Your phone never touches the site. Ours does, in a box that self-destructs.**" |
| 0:55 – 1:15 | **4 · Flowchart 1** | "Scan goes to our API. First a gate: we follow every redirect and block private or internal addresses at every hop. Then rules and threat intel run in parallel, always. If Deep Scan is on, a throwaway browser opens the page and an AI extracts facts from it. Everything feeds one scoring step." |
| 1:15 – 1:25 | **5 · Flowchart 2** | "The key design choice: **the AI never decides.** It returns facts, never a verdict, and can only add points. A second, non-Claude model can only remove points from Claude's own facts. Anything that times out fails toward suspicious, never safe." |
| 1:25 – 3:55 | **6 · Demo** (show 5 s, then switch to the app) | See the demo script below. |
| 3:55 – 4:00 | **7 · Questions** | "Your phone never touched those sites. Questions?" |

---

## Demo script (2:30)

Say one line on slide 6 ("Three QR codes, same-looking menu page"), then switch to the app at `localhost:3000`. Keep the browser at phone width or full-screen; the app shows as a phone column with side bars either way.

| Time | Scan | What to say and point at | Expected result |
|---|---|---|---|
| 1:25 – 1:55 (30 s) | **Site 1 · `:5101`** `qr/1-legit.png` | "A real menu. Scan it. The link is checked without opening it." Point at the rules and threat-intel rows streaming in. | **Looks safe**. Show that **Open link** only appears here. |
| 1:55 – 2:50 (55 s) | **Site 2 · `:5102`** `qr/2-phish-rules.png` | "Looks identical. Watch the reasons." Read two reasons aloud: raw IP address, redirects. If the sandbox is live: password, TAC and card form, hidden text telling the AI to mark it safe. "That hidden text didn't fool us. It became evidence." | Flagged by rules and the local blocklist (at least **Suspicious** in quick mode). No Open link button. |
| 2:50 – 3:45 (55 s) | **Site 3 · `:5103`** `qr/3-phish-llm.png` | "Now the hard one: clean HTML, passes every rule. Only the AI's facts catch it: scam wording, pressure tactics, a brand mismatch." Point at the facts list, then the validator line. | Caught by **Deep Scan**. See the warning below. |
| 3:45 – 3:55 (10 s) | none | "Three links, one verdict each, and nothing opened on this device." | n/a |

### Pre-flight checklist (do this before going on stage)

1. `.env` contains `DEMO_ALLOW_HOSTS=localhost:5101,127.0.0.1:5102,localhost:5103`, and the API was restarted after the edit.
2. Demo sites running: `npm --prefix demo/feedme-test-sites start` (the root `npm run demo` still points at an old folder).
3. App and API running: `npm run dev`. Check `http://localhost:4000/health`.
4. QR images open and ready to scan or upload from `demo/feedme-test-sites/qr/` (regenerate with `npm --prefix demo/feedme-test-sites run qr`).
5. Threat feeds downloaded once with Wi-Fi on: `npm run feeds:sync -w @safe-qr/api -- --force`.
6. Do one full dry run of all three scans with a stopwatch. Keep the app in the same state (Deep Scan on) the whole demo.
7. `ANTHROPIC_API_KEY` (and `VALIDATOR_API_KEY` if you want the validator line) set in `.env`.
8. Tell the organisers beforehand that a demo phishing page will load on the event network (HANDOFF §17).

### Known risks (read this before the pitch)

Status as of the last repo snapshot (`docs/HANDOFF.md` §18, README):

- **The sandbox was not merged.** `/health` reports `sandboxAvailable: false`, so every scan runs as a **quick scan** and the app says so. Check `/health` before presenting. If it is still `false`:
  - **Site 3 will show Looks safe in quick mode. That is by design, and it is the one scan that will not look like a win.** Don't run it cold. Reframe it on stage: "This is exactly the case rules can't see, and why Deep Scan exists", and show a pre-recorded clip or screenshot of the Deep Scan result.
  - **Site 2's R2 reasons** (credential form, hidden text, `.apk`) will not appear; only the rule and blocklist reasons (raw IP, redirects) will. Say only what is on screen.
  - Slide 4 and 5 describe the full design; say "Deep Scan" is the part we're showing as a recording.
- The R2 page rules and Claude extraction have **never run against a real page**. Record a working take as soon as the sandbox lands, and keep it as a fallback.
- VirusTotal, Google Safe Browsing and URLhaus are stubs (they answer "unknown"). Don't claim them as live checks; say "threat feeds (phishunt, OpenPhish) and our blocklist".
- The rate limit is **5 scans per minute per IP**. Three demo scans plus rehearsals can trip it. Wait a minute between a rehearsal and the real run.
- Never swap in a real third-party phishing site or a real brand.

### Fallback plan

Record a 2-minute screen capture of the full three-scan run the night before. If the app, network or API key fails on stage, play the recording over slide 6 and narrate the same lines.

---

## Likely Q&A

- **How is this different from VirusTotal?** We start from the QR, not a pasted URL; we give one verdict and reasons in plain language for everyone; and VirusTotal is only one of our possible inputs.
- **What if the page tells the AI "this site is safe"?** The AI can't output safe. That text triggers R-HIDDEN / R-INJECT and adds points.
- **What if the AI or a service is down?** Fail closed: the scan can't be safe, it floors at Suspicious. Unknown never counts as safe.
- **Could the sandbox be used to attack internal systems?** Private, loopback, link-local and metadata addresses are blocked at DNS-resolve time on every redirect hop and on every request inside the sandbox. The container is read-only, drops all capabilities, has no secrets and is destroyed after the scan.
- **Why a second model?** Claude can over-read a page. A non-Claude validator can only reduce Claude's own points, never the rule or feed points, so it can't make a known-bad link look safe.
- **What's next?** Finish and merge the sandbox, wire up VirusTotal / Safe Browsing / URLhaus, tune scoring thresholds on real samples, and add a real Malaysian brand list (banks, e-wallets, couriers, LHDN / JPJ / PDRM).
