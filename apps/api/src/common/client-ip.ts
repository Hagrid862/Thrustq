import type { IncomingMessage } from 'node:http';
import { isIPv4, isIPv6 } from 'node:net';
import type { Config } from '../config/config.js';

// The client's IP address behind proxies (ADR 0003, Hosting), for the per-IP rate limits.
//
// In production the chain is: browser → Railway's edge → `web` (Next.js) → `api` over the private network.
// - The edge writes the address of the client in `X-Real-IP`, replacing whatever the client sent.
// - Its `X-Forwarded-For` ends with a node of Railway's own network, and Railway promises no number of entries, so
//   counting entries from the end names the wrong machine. The header is not read in production.
// - `web` forwards `/api/*` with both headers unchanged, and the API's peer is `web`, which only the private network
//   reaches.
// So production names the one header its proxy writes: `TRUSTED_CLIENT_IP_HEADER=x-real-ip`. Behind a proxy that only
// appends to `X-Forwarded-For`, `TRUSTED_PROXY_HOPS` says how many entries at its end are trusted. Locally, and when
// neither is set, no header is read: the connection's address is the client.

/** Which header of a request, if any, a proxy we trust wrote. */
export type ProxyTrust = Pick<Config, 'TRUSTED_CLIENT_IP_HEADER' | 'TRUSTED_PROXY_HOPS'>;

/**
 * The client's address. With `TRUSTED_CLIENT_IP_HEADER`, the one address in that header, and nothing else is read: a
 * request without it (or with something that is not one address) counts as its connection's address. Otherwise
 * `forwardedIp`. `undefined` only when even the connection's address is unusable.
 */
export function clientIp(
  request: { headers: IncomingMessage['headers']; socket: { remoteAddress?: string | undefined } },
  trust: ProxyTrust,
): string | undefined {
  const peer = normaliseIp(request.socket.remoteAddress);
  if (peer === undefined) return undefined;
  const header = trust.TRUSTED_CLIENT_IP_HEADER;
  if (header === undefined) {
    return forwardedIp(peer, request.headers['x-forwarded-for'], trust.TRUSTED_PROXY_HOPS);
  }
  const value = request.headers[header];
  return (typeof value === 'string' ? normaliseIp(value) : undefined) ?? peer;
}

/**
 * The `trustedHops`-th entry of `X-Forwarded-For` counted from the end, or the connection's address `peer` when
 * `trustedHops` is 0. Walking from the end stops at the first entry that is not an IP address (and then keeps the one
 * before it), and at the start of the header when it is shorter than expected.
 */
function forwardedIp(peer: string, forwardedFor: string | string[] | undefined, trustedHops: number): string {
  let ip = peer;
  // Node joins repeated headers with ", " already; an array only comes from tests or other callers.
  const header = typeof forwardedFor === 'string' ? forwardedFor : (forwardedFor ?? []).join(',');
  const entries = header.split(',').filter((entry) => entry.trim() !== '');
  for (let hop = 1; hop <= trustedHops; hop++) {
    const entry = entries.at(-hop);
    if (entry === undefined) break;
    const next = normaliseIp(entry);
    if (next === undefined) break;
    ip = next;
  }
  return ip;
}

/**
 * An IP address in one spelling: trimmed, IPv4-mapped IPv6 (`::ffff:1.2.3.4`, as dual-stack sockets report IPv4)
 * as plain IPv4, IPv6 lowercased and fully expanded, without a zone (`%eth0`). `undefined` for anything else.
 */
export function normaliseIp(value: string | undefined): string | undefined {
  const text = value?.trim().replace(/%.*$/, '');
  if (!text) return undefined;
  if (isIPv4(text)) return text;
  if (!isIPv6(text)) return undefined;
  const groups = expandIPv6(text.toLowerCase());
  if (groups.slice(0, 6).join(':') === '0000:0000:0000:0000:0000:ffff') {
    const [high = 0, low = 0] = groups.slice(6).map((group) => Number.parseInt(group, 16));
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  return groups.join(':');
}

/**
 * What the per-IP limits count: an IPv4 address as it is, an IPv6 address by its /64. One home or one server usually
 * gets a whole /64, so counting single IPv6 addresses would let one machine take a fresh address per request.
 */
export function ipRateLimitSubject(ip: string): string {
  if (!ip.includes(':')) return ip;
  return `${expandIPv6(ip).slice(0, 4).join(':')}::/64`;
}

/** The eight groups of a valid IPv6 address, four hex digits each. An IPv4 tail becomes the last two groups. */
function expandIPv6(ip: string): string[] {
  let text = ip;
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', rest] = text.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = rest === undefined || rest === '' ? [] : rest.split(':');
  const middle = rest === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...middle, ...right].map((group) => group.padStart(4, '0'));
}
