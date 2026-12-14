import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { env } from '../config/env.js';

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export interface SafeDestination {
  url: URL;
  hostname: string;
  address: ResolvedAddress;
}

export type AddressResolver = (hostname: string) => Promise<ResolvedAddress[]>;

export class UnsafeDestinationError extends Error {
  constructor(message = 'The endpoint destination is not publicly routable.') {
    super(message);
    this.name = 'UnsafeDestinationError';
  }
}

export class DestinationResolutionError extends Error {
  constructor(message = 'The endpoint destination could not be resolved.') {
    super(message);
    this.name = 'DestinationResolutionError';
  }
}

const blockedIpv4 = new BlockList();
const blockedIpv6 = new BlockList();

for (const [range, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['168.63.129.16', 32]
] as const) {
  blockedIpv4.addSubnet(range, prefix, 'ipv4');
}

for (const [range, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2001:20::', 28],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20]
] as const) {
  blockedIpv6.addSubnet(range, prefix, 'ipv6');
}

const publicIpv6 = new BlockList();
publicIpv6.addSubnet('2000::', 3, 'ipv6');

export function isPubliclyRoutable(address: string, family = isIP(address)): boolean {
  if (isIP(address) !== family) return false;
  if (family === 4) return !blockedIpv4.check(address, 'ipv4');
  if (family === 6) {
    return publicIpv6.check(address, 'ipv6') && !blockedIpv6.check(address, 'ipv6');
  }
  return false;
}

const defaultResolver: AddressResolver = async (hostname) => {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new DestinationResolutionError()),
          env.DELIVERY_DNS_TIMEOUT_MS
        );
      })
    ]);
    return records.flatMap((record) =>
      record.family === 4 || record.family === 6
        ? [{ address: record.address, family: record.family }]
        : []
    );
  } catch {
    throw new DestinationResolutionError();
  } finally {
    if (timeout) clearTimeout(timeout);
  }
};

function isNonPublicHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized.endsWith('.home.arpa') ||
    normalized === 'metadata.google.internal'
  );
}

export async function resolveSafeDestination(
  rawUrl: string,
  resolver: AddressResolver = defaultResolver
): Promise<SafeDestination> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeDestinationError('The endpoint URL is malformed.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new UnsafeDestinationError('Only credential-free HTTP and HTTPS destinations are allowed.');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (!hostname || isNonPublicHostname(hostname)) {
    throw new UnsafeDestinationError();
  }

  let addresses: ResolvedAddress[];
  const literalFamily = isIP(hostname);
  if (literalFamily === 4 || literalFamily === 6) {
    addresses = [{ address: hostname, family: literalFamily }];
  } else {
    addresses = await resolver(hostname);
  }

  if (addresses.length === 0) {
    throw new DestinationResolutionError();
  }
  if (addresses.some(({ address, family }) => !isPubliclyRoutable(address, family))) {
    throw new UnsafeDestinationError();
  }

  return { url, hostname, address: addresses[0]! };
}
