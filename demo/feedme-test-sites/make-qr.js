// Writes qr/*.png. HOST is the name the legit + LLM sites use; IP is the raw IP for the rules site (R-IP).
// For a phone camera on the same Wi-Fi: HOST=192.168.x.x IP=192.168.x.x npm run qr
const QRCode = require('qrcode');
const fs = require('fs');

const host = process.env.HOST || 'localhost';
const ip = process.env.IP || '127.0.0.1';
const targets = {
  '1-legit': `http://${host}:5101/`,
  '2-phish-rules': `http://${ip}:5102/go/claim`,
  '3-phish-llm': `http://${host}:5103/`,
};

fs.mkdirSync('qr', { recursive: true });
(async () => {
  for (const [name, url] of Object.entries(targets)) {
    await QRCode.toFile(`qr/${name}.png`, url, { width: 400 });
    console.log(`qr/${name}.png -> ${url}`);
  }
})();
