import dns from 'node:dns';
import net from 'node:net';
import type { LookupFunction } from 'node:net';
import { env } from '../env';
import { hostMatchesAny } from '../hosts';

export class SsrfError extends Error {
  readonly code = 'ESSRF';
  constructor(readonly host: string) {
    super('Destination is not allowed');
  }
}

const blocked = new net.BlockList();
// IPv4
for (const [addr, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local + cloud metadata (169.254.169.254)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
] as const) {
  blocked.addSubnet(addr, prefix, 'ipv4');
}
// IPv6
for (const [addr, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64 (may embed private v4)
  ['64:ff9b:1::', 48],
  ['100::', 64], // discard
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 (may embed private v4)
  ['fc00::', 7], // unique local (incl. fd00:ec2::254 metadata)
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(addr, prefix, 'ipv6');
}

/** True if the IP is private, loopback, link-local, metadata or otherwise non-public. */
export function isBlockedAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return blocked.check(ip, 'ipv4');
  if (family === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped (::ffff:a.b.c.d / ::ffff:7f00:1) and IPv4-compatible: check the embedded v4.
    const mapped = lower.match(/^::(ffff:(0:)?)?(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[3]) return blocked.check(mapped[3], 'ipv4');
    const hexMapped = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped?.[1] && hexMapped[2]) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      return blocked.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, 'ipv4');
    }
    return blocked.check(ip, 'ipv6');
  }
  return true; // not an IP at all: refuse
}

/** DEV ONLY bypass for the demo site. */
export function isDemoAllowed(url: URL): boolean {
  return env.DEMO_ALLOW_HOSTS.length > 0 && hostMatchesAny(url, env.DEMO_ALLOW_HOSTS);
}

function bareHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

/** Resolve the URL's host and throw SsrfError if any address is not public. */
export async function assertPublicUrl(url: URL): Promise<void> {
  if (isDemoAllowed(url)) return;
  const host = bareHostname(url);
  if (net.isIP(host)) {
    if (isBlockedAddress(host)) throw new SsrfError(host);
    return;
  }
  let addrs: dns.LookupAddress[];
  try {
    addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new SsrfError(host); // unresolvable: fail closed
  }
  if (addrs.length === 0 || addrs.some((a) => isBlockedAddress(a.address))) throw new SsrfError(host);
}

/**
 * A `lookup` for http(s).request that re-checks at connect time,
 * so DNS rebinding between the pre-check and the request is caught.
 */
export function guardedLookup(url: URL): LookupFunction {
  const allowed = isDemoAllowed(url);
  return (hostname, options, callback) => {
    dns.lookup(hostname, { all: true, verbatim: true, family: options.family }, (err, addrs) => {
      if (err) return callback(err, '', 0);
      const bad = addrs.length === 0 || (!allowed && addrs.some((a) => isBlockedAddress(a.address)));
      if (bad) return callback(new SsrfError(hostname), '', 0);
      if (options.all) return (callback as (e: null, a: dns.LookupAddress[]) => void)(null, addrs);
      const first = addrs[0]!;
      callback(null, first.address, first.family);
    });
  };
}
