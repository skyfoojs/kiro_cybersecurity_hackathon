// Site 3 (llm) — clean HTML; only the scam wording in the notice is caught, by the LLM.
const { page, OUTLET, BRAND, phishLlmNotice, qrBlock, html } = require('./_shared.js');

module.exports = async (req, res) => {
  const qr = await qrBlock(req.headers.host, '/');
  html(res, 200, page(`${BRAND} - ${OUTLET}`, { notice: phishLlmNotice, qr }));
};
