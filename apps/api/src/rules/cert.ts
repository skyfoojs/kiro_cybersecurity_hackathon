import dns from 'node:dns';
import net from 'node:net';
import tls from 'node:tls';
import { isBlockedAddress, isDemoAllowed } from '../security/ssrf';

const TLS_TIMEOUT_MS = 5_000;

export type CertInfo = {
  cert: tls.PeerCertificate;
  /** Node's verification error code, e.g. DEPTH_ZERO_SELF_SIGNED_CERT. null = chain verified. */
  authError: string | null;
};

/** One TLS handshake per host and scan, shared by R-TLS and R-CERTMISMATCH. */
export type CertCache = Map<string, Promise<CertInfo | null>>;

const SELF_SIGNED = new Set(['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN']);

export function isSelfSigned(info: CertInfo): boolean {
  return info.authError !== null && SELF_SIGNED.has(info.authError);
}

export function certAgeDays(info: CertInfo, now = Date.now()): number | null {
  const from = Date.parse(info.cert.valid_from);
  return Number.isNaN(from) ? null : Math.floor((now - from) / 86_400_000);
}

/** Does the certificate cover this hostname? false = mismatch. */
export function certCoversHost(host: string, cert: tls.PeerCertificate): boolean {
  return tls.checkServerIdentity(host, cert) === undefined;
}

/** Names the certificate is issued for, as plain text (SANs, else CN). Truncated. */
export function certNames(cert: tls.PeerCertificate, max = 80): string {
  const sans = (cert.subjectaltname ?? '')
    .split(',')
    .map((s) => s.trim().replace(/^(DNS|IP Address):/, ''))
    .filter(Boolean);
  const cn = typeof cert.subject?.CN === 'string' ? [cert.subject.CN] : [];
  const names = (sans.length > 0 ? sans : cn).join(', ');
  return names.length > max ? `${names.slice(0, max - 1)}…` : names;
}

/** Resolve the host and pick a public IP. We connect to this exact IP, so DNS cannot change between check and connect. */
async function pickPublicIp(url: URL): Promise<string | null> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const demo = isDemoAllowed(url);
  if (net.isIP(host)) return demo || !isBlockedAddress(host) ? host : null;
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    if (addrs.length === 0) return null;
    if (!demo && addrs.some((a) => isBlockedAddress(a.address))) return null;
    return addrs[0]!.address;
  } catch {
    return null;
  }
}

async function fetchCert(url: URL): Promise<CertInfo | null> {
  const ip = await pickPublicIp(url);
  if (!ip) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve) => {
    const socket = tls.connect({
      host: ip,
      port: 443,
      servername: net.isIP(host) ? undefined : host,
      rejectUnauthorized: false, // we inspect the certificate; we never send data
      timeout: TLS_TIMEOUT_MS,
    });
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const authError = socket.authorized ? null : String(socket.authorizationError ?? 'UNKNOWN');
      socket.destroy();
      resolve(cert && cert.valid_from ? { cert, authError } : null);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(null);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(null);
    });
  });
}

/**
 * The peer certificate for an https URL on port 443, or null (not https, no TLS, blocked IP, timeout).
 * null means "unknown", never "fine".
 */
export function getPeerCert(url: URL, cache: CertCache): Promise<CertInfo | null> {
  if (url.protocol !== 'https:' || (url.port !== '' && url.port !== '443')) return Promise.resolve(null);
  const key = url.hostname;
  let p = cache.get(key);
  if (!p) {
    p = fetchCert(url).catch(() => null);
    cache.set(key, p);
  }
  return p;
}
