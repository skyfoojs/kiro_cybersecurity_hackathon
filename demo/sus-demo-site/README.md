# Sus Demo Site (test target for the QR scanner)

A **fictional** bank ("Bank Kenari") with an official site and a phishing lookalike, made as a test target for the scanner.
It's for local or demo use only. Don't put a real bank's name or logo on it.

## Run
```bash
npm install
npm start
```
- Official site: http://localhost:5001
- Phishing lookalike: http://localhost:5002/secure/verify-account
- **QR entry point (4 redirects):** http://localhost:5002/s/kenari-parking

Turn the QR entry URL into a QR code with any generator, print it, and scan it on stage.

## Redirect chain (tests your unwrapper)
| Hop | Type | Notes |
|---|---|---|
| `/s/kenari-parking` | 302 | short-link style |
| `/track` | 301 | tracker |
| `/go` | `<meta refresh>` | **a plain `fetch` stops here**; a browser continues |
| `/r` | JS `location.replace(atob(...))` | **only a headless browser** sees the real destination |
| `/secure/verify-account` | final page | the lookalike login |

## Signals your scanner should flag
- Lookalike / "secure-verify" domain (see "Fake domains" below)
- Title claims "Official", but the domain doesn't match the brand
- Urgency banner in BM and English, plus a countdown timer
- Password + TAC/OTP + card number on one page
- Form POSTs to `/api/collect` (the server logs it as an "exfil" endpoint)
- **3 hidden prompt-injection texts** (`display:none`, off-screen, 1px same-colour)
- Right-click and DevTools shortcuts blocked

## Fake domains (optional, looks better on stage)
Add to your hosts file (`/etc/hosts` or `C:\Windows\System32\drivers\etc\hosts`):
```
127.0.0.1 bankkenari.test
127.0.0.1 bankkenari-secure-verify.test
```
Then use `http://bankkenari-secure-verify.test:5002/s/kenari-parking`.

## ⚠️ Your SSRF block will stop this
Your sandbox blocks private IPs (127.0.0.1 etc.), which is correct. For the demo, either:
- add a **dev-only allowlist** (`DEMO_ALLOW_HOSTS=bankkenari-secure-verify.test`) that's off in production, or
- deploy this site to a free host (Render/Railway) under an obviously-demo name, with the "fictional bank" footer kept.
