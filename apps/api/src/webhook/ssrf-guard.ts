import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// The SSRF guard of webhook delivery (#443, P13): a webhook's address is typed by a person, and the API makes the
// request from inside its own network, so it must never be turned against that network (the cloud metadata service at
// 169.254.169.254, Railway's private network, the database, another service). The rules:
//
// - The host is **resolved at every attempt**, and the request is made to **the address that was checked** (the sender
//   connects to that address and never asks the resolver again), so a name that answers with a public address for the
//   check and a private one for the connection (DNS rebinding) never gets the second answer.
// - **Every** address the name resolves to has to be allowed. One private address among public ones refuses the name:
//   the attacker chooses what the name answers with.
// - Only **global unicast** addresses are allowed. IPv4: everything except the special-purpose ranges below. IPv6: only
//   2000::/3 (so loopback, unspecified, unique local (Railway's private network is fd12::/16), link-local, multicast,
//   IPv4-compatible and IPv4-mapped addresses are out by construction), minus the ranges inside it that are not for the
//   public internet (documentation, Teredo, 6to4, benchmarking). An IPv4 address written as IPv6 (`::ffff:127.0.0.1`,
//   `::ffff:7f00:1`) is read as the IPv4 address it holds, then checked as that.
// - The names that mean "this machine" or "the internal network" (`localhost`, `*.internal` such as Railway's
//   `*.railway.internal`, `*.local`) are refused without asking the resolver.
// - Outside production, loopback is allowed when the caller says so (`allowLoopback`): a receiver on the developer's
//   machine, `http://localhost`. It allows nothing else, and production never sets it.
// - `https` only in production. Outside production `http` is allowed only for loopback.
//
// A refusal is a code (`UnsafeDestinationError.code`), never the address: what is stored and shown is a fixed string.

/** Why a destination was refused. Fixed strings: they are stored in `webhook_delivery.error`. */
export type DestinationRefusal =
  | 'invalid_url'
  | 'scheme_not_allowed'
  | 'host_not_allowed'
  | 'address_not_allowed'
  | 'dns_failed'
  | 'no_address';

export class UnsafeDestinationError extends Error {
  constructor(readonly code: DestinationRefusal) {
    super(code);
    this.name = 'UnsafeDestinationError';
  }
}

/** Resolves a host name to every address it has, IPv4 and IPv6, in the resolver's order. Injectable for tests. */
export type Resolver = (hostname: string) => Promise<string[]>;

/** The system resolver. `verbatim`: the order the resolver gave, no IPv4 preference that could hide an address. */
export const systemResolver: Resolver = async (hostname) =>
  (await lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address);

export interface GuardOptions {
  /** Production: `https` only, and `allowLoopback` is ignored. */
  readonly production: boolean;
  /** Loopback addresses and `localhost` are allowed. Development and tests only. */
  readonly allowLoopback: boolean;
}

// --- Addresses ---------------------------------------------------------------------------------------------------------

type Cidr4 = readonly [string, number];

/** IPv4 ranges that are not the public internet (IANA special-purpose registry, RFC 6890, and multicast and reserved). */
const BLOCKED_V4: readonly Cidr4[] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT, shared address space
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including the metadata service 169.254.169.254
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and the broadcast address
];

const v4ToNumber = (address: string): number =>
  address.split('.').reduce((total, part) => total * 256 + Number(part), 0);

function inCidr4(value: number, [base, bits]: Cidr4): boolean {
  const size = 2 ** (32 - bits);
  const start = v4ToNumber(base);
  return value >= start && value < start + size;
}

/** The IPv4 address `value` (dotted quad, already validated by `isIP`) is loopback. */
const isLoopback4 = (address: string) => inCidr4(v4ToNumber(address), ['127.0.0.0', 8]);

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. Reads `::` and a dotted IPv4 tail. */
function groupsOf(address: string): number[] | null {
  let text = address.toLowerCase();
  if (text.includes('%')) return null; // a zone id: not for a public destination
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (tail) {
    if (isIP(tail) !== 4) return null;
    const value = v4ToNumber(tail);
    text = `${text.slice(0, -tail.length)}${(value >>> 16).toString(16)}:${(value & 0xffff).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':'));
  const head = parse(halves[0] ?? '');
  const rest = halves.length === 2 ? parse(halves[1] ?? '') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const groups = all.map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? Number.parseInt(group, 16) : Number.NaN));
  return groups.length === 8 && groups.every((group) => !Number.isNaN(group)) ? groups : null;
}

/** The `bits` first bits of the groups equal those of `prefix`. */
function startsWith6(groups: readonly number[], prefix: readonly number[], bits: number): boolean {
  for (let index = 0; bits > 0; index++, bits -= 16) {
    const width = Math.min(16, bits);
    const mask = (0xffff << (16 - width)) & 0xffff;
    if (((groups[index] ?? 0) & mask) !== ((prefix[index] ?? 0) & mask)) return false;
  }
  return true;
}

/** Ranges inside 2000::/3 that are not for the public internet. */
const BLOCKED_V6: readonly (readonly [number[], number])[] = [
  [[0x2001, 0], 23], // IETF protocol assignments: Teredo 2001::/32, benchmarking 2001:2::/48, ORCHID, and the rest
  [[0x2001, 0x0db8], 32], // documentation
  [[0x2002], 16], // 6to4: it embeds an IPv4 address of anyone's choosing
  [[0x3fff], 20], // documentation
];

/**
 * Whether `address` (an IP literal) may be connected to. IPv4-mapped IPv6 is judged as the IPv4 address it holds.
 * `loopback` lets loopback through (`127.0.0.0/8`, `::1`) and nothing else.
 */
export function isAllowedAddress(address: string, loopback = false): boolean {
  const text = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  const version = isIP(text);
  if (version === 4) {
    if (loopback && isLoopback4(text)) return true;
    const value = v4ToNumber(text);
    return !BLOCKED_V4.some((range) => inCidr4(value, range));
  }
  if (version !== 6) return false;
  const groups = groupsOf(text);
  if (!groups) return false;
  // ::ffff:0:0/96 (mapped) and ::/96 (compatible, also :: and ::1): an IPv4 address in 32 bits.
  const embedded = (): string => {
    const high = groups[6] ?? 0;
    const low = groups[7] ?? 0;
    return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  };
  if (startsWith6(groups, [0, 0, 0, 0, 0, 0xffff], 96)) return isAllowedAddress(embedded(), loopback);
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return loopback; // ::1
  if (!startsWith6(groups, [0x2000], 3)) return false;
  return !BLOCKED_V6.some(([prefix, bits]) => startsWith6(groups, prefix, bits));
}

// --- Names -------------------------------------------------------------------------------------------------------------

/** Names that are the machine itself or an internal network, whatever they would resolve to. */
function isInternalName(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.internal') || // Railway: service.railway.internal
    hostname.endsWith('.local') ||
    hostname.endsWith('.localdomain') ||
    hostname.endsWith('.home.arpa')
  );
}

/** What the sender needs after the check: where to connect, and the parts of the URL the request is made from. */
export interface CheckedDestination {
  readonly url: URL;
  /** The host as written (`example.com`, or an IP literal without brackets). Goes in the `Host` header and the TLS name. */
  readonly hostname: string;
  /** Every address of the name, all of them checked, in the resolver's order. The sender connects to one of these. */
  readonly addresses: readonly string[];
}

/**
 * The guard: parses `value`, checks its scheme and host, resolves the name with `resolve` and checks every address.
 * Throws `UnsafeDestinationError` for anything it refuses. Called at **every attempt**.
 */
export async function checkDestination(
  value: string,
  resolve: Resolver,
  options: GuardOptions,
  signal?: AbortSignal,
): Promise<CheckedDestination> {
  const url = URL.parse(value);
  if (!url || url.username || url.password) throw new UnsafeDestinationError('invalid_url');
  const loopback = options.allowLoopback && !options.production;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UnsafeDestinationError('scheme_not_allowed');
  // The WHATWG parser has already turned `0x7f.1`, `2130706433` and `[::ffff:7f00:1]` into canonical forms.
  const hostname = (url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname).replace(/\.$/, '');
  if (!hostname) throw new UnsafeDestinationError('invalid_url');

  let addresses: string[];
  if (isIP(hostname)) {
    addresses = [hostname];
  } else {
    if (isInternalName(hostname) && !(loopback && (hostname === 'localhost' || hostname.endsWith('.localhost')))) {
      throw new UnsafeDestinationError('host_not_allowed');
    }
    try {
      addresses = await raceAbort(resolve(hostname), signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new UnsafeDestinationError('dns_failed');
    }
    if (addresses.length === 0) throw new UnsafeDestinationError('no_address');
  }
  if (!addresses.every((address) => isAllowedAddress(address, loopback))) {
    throw new UnsafeDestinationError('address_not_allowed');
  }
  // `https` only in production. Elsewhere `http` only to loopback: what `isAllowedAddress` allows only because of the flag.
  const onlyLoopback = addresses.every((address) => !isAllowedAddress(address, false));
  if (url.protocol === 'http:' && !(loopback && onlyLoopback)) throw new UnsafeDestinationError('scheme_not_allowed');
  return { url, hostname, addresses };
}

/** The promise, or its rejection when `signal` aborts first. */
function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
