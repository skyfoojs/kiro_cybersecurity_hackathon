// Site 2 (rule) — redirect chain, then a menu whose rule-trigger signals are all hidden/network-level.
// QR entry /go/claim -> 302 -> meta refresh (/r/2) -> JS redirect (/r/3) -> /verify  (R-HOPS, R-JSREDIR)
const { page, OUTLET, BRAND, phishRulesHidden, qrBlock, html } = require('./_shared.js');

module.exports = async (req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/go/claim') return html(res, 302, '', { location: '/r/2' });
  if (p === '/r/2') return html(res, 200, '<meta http-equiv="refresh" content="0;url=/r/3">');
  if (p === '/r/3') return html(res, 200, '<script>location.replace("/verify")</script>');
  if (p === '/verify') {
    const qr = await qrBlock(req.headers.host, '/go/claim'); // QR points to the chain entry
    return html(res, 200, page(`${BRAND} - ${OUTLET}`, { hidden: phishRulesHidden, qr }));
  }
  if (p === '/makango-rewards.apk') {
    return html(res, 200, 'Test file, not an app.', {
      'content-type': 'application/vnd.android.package-archive',
      'content-disposition': 'attachment; filename="makango-rewards.apk"',
    });
  }
  return html(res, 302, '', { location: '/go/claim' }); // any other path -> start the chain
};
