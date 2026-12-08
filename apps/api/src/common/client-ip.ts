import { isIPv4, isIPv6 } from 'node:net';

// The client's IP address behind proxies (ADR 0003, Hosting), for the per-IP rate limits.
//
// In production the chain is: browser → Railway's edge → `web` (Next.js) → `api` over the private network.
// - The edge writes the address it received the request from at the end of `X-Forwarded-For` (and in `X-Real-IP`).
//   A client can send its own `X-Forwarded-For`; whatever it sends stays to the left of what the edge writes.
//   Railway doesn't document this: it is checked once on the deployed app (docs/needs-nikodem.md, #172).
// - `web` forwards `/api/*` with `X-Forwarded-For` unchanged: Next's rewrite proxy runs without `xfwd`, so it
//   appends nothing, and sets nothing when the header is missing.
// - The API's peer is `web`, which only the private network reaches.
// So in production exactly one entry, the last one, was written by a proxy we trust: `TRUSTED_PROXY_HOPS=1`.
// Everything to its left is the client's word and is never used. Locally, and when nothing is configured, the hop
// count is 0 and the header is ignored: the connection's address is the client.

/**
 * The client's address: the `trustedHops`-th entry of `X-Forwarded-For` counted from the end, or the connection's
 * address when `trustedHops` is 0. Walking from the end stops at the first entry that is not an IP address (and then
 * keeps the one before it), and at the start of the header when it is shorter than expected. Addresses come back
 * normalised by `normaliseIp`; `undefined` only when even the connection's address is unusable.
 */
export function clientIp(
  peer: string | undefined,
  forwardedFor: string | readonly string[] | undefined,
  trustedHops: number,
): string | undefined {
  let ip = normaliseIp(peer);
  if (trustedHops === 0 || ip === undefined) return ip;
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
