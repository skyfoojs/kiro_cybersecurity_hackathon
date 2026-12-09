// Site 1 (normal) — plain menu, should be SAFE.
const { page, OUTLET, BRAND, qrBlock, html } = require('./_shared.js');

module.exports = async (req, res) => {
  const qr = await qrBlock(req.headers.host, '/');
  html(res, 200, page(`${BRAND} - ${OUTLET}`, { qr }));
};
