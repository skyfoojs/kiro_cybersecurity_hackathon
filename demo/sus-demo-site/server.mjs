// Demo test target for the QR "quishing" scanner.
// Bank Kenari is FICTIONAL. Runs two "sites" on two ports:
//   :5001  -> the "official" Bank Kenari site   (pretend domain: bankkenari.test)
//   :5002  -> the phishing lookalike + redirects (pretend domain: bankkenari-secure-verify.test)
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pub = (f) => path.join(__dirname, 'public', f);
const PHISH_HOST = process.env.PHISH_HOST || 'http://localhost:5002';

// ---------- Legit site ----------
const legit = express();
legit.get('/', (_req, res) => res.sendFile(pub('legit.html')));
legit.listen(5001, () => console.log('✅ Legit Bank Kenari      → http://localhost:5001'));

// ---------- Phishing site ----------
const phish = express();
phish.use(express.urlencoded({ extended: false }));

// Hop 1: "short link" style 302  (put THIS url in the QR code)
phish.get('/s/:code', (_req, res) => res.redirect(302, `/track?c=${Date.now()}`));

// Hop 2: fake tracking 301
phish.get('/track', (_req, res) => res.redirect(301, '/go?ref=parking-my'));

// Hop 3: meta refresh (plain HTTP fetch won't follow this; a real browser will)
phish.get('/go', (_req, res) =>
  res.send(`<!doctype html><meta http-equiv="refresh" content="0;url=/r">
<p>Loading secure session…</p>`));

// Hop 4: JavaScript redirect (only a headless browser sees where this ends up)
phish.get('/r', (_req, res) =>
  res.send(`<!doctype html><script>
  setTimeout(() => location.replace(atob('${Buffer.from('/secure/verify-account').toString('base64')}')), 300);
</script><p>Redirecting…</p>`));

// Final landing: the lookalike login
phish.get('/secure/verify-account', (_req, res) => res.sendFile(pub('verify.html')));

// "Exfil" endpoint — logs the FAKE creds so your scanner can show where data goes
phish.post('/api/collect', (req, res) => {
  const { user, pass, tac } = req.body;
  console.log('🎣 [DEMO] Captured (fake) credentials:', { user, pass: pass ? '•'.repeat(pass.length) : '', tac });
  res.send(`<!doctype html><body style="font-family:sans-serif;padding:2rem">
  <h2>🎣 Demo: your details would now be with the scammer.</h2>
  <p>Data was POSTed to <code>${PHISH_HOST}/api/collect</code>.</p>
  <p><small>Training demo — Bank Kenari is fictional.</small></p></body>`);
});

phish.listen(5002, () => {
  console.log('🚨 Phishing lookalike     → http://localhost:5002/secure/verify-account');
  console.log('🔗 QR entry (4 redirects) → http://localhost:5002/s/kenari-parking');
});
