import { describe, expect, it } from 'vitest';
import { clientIp, ipRateLimitSubject, normaliseIp } from './client-ip.js';

const web = 'fd12:3456:789a::5'; // `web` on Railway's private network: the API's peer.

const request = (peer: string | undefined, headers: Record<string, string | string[]> = {}) => ({
  socket: { remoteAddress: peer },
  headers,
});

describe('clientIp with a header the proxy writes (Railway)', () => {
  const trust = { TRUSTED_CLIENT_IP_HEADER: 'x-real-ip', TRUSTED_PROXY_HOPS: 1 };

  it('takes the address the edge wrote in it', () => {
    expect(clientIp(request(web, { 'x-real-ip': '203.0.113.9' }), trust)).toBe('203.0.113.9');
    expect(clientIp(request(web, { 'x-real-ip': '::ffff:203.0.113.9' }), trust)).toBe('203.0.113.9');
  });

  it('never reads X-Forwarded-For, whose last entry is a node of the edge', () => {
    const headers = { 'x-forwarded-for': '203.0.113.9, 192.0.2.33', 'x-real-ip': '203.0.113.9' };
    expect(clientIp(request(web, headers), trust)).toBe('203.0.113.9');
    expect(clientIp(request(web, { 'x-forwarded-for': '1.1.1.1' }), trust)).toBe(normaliseIp(web));
  });

  it('counts a request without one usable address as its connection', () => {
    for (const value of ['', 'unknown', '203.0.113.9, 1.1.1.1', '203.0.113.9:4711', ['203.0.113.9']]) {
      expect(clientIp(request(web, { 'x-real-ip': value }), trust), String(value)).toBe(normaliseIp(web));
    }
  });

  it('has no address without a usable connection address', () => {
    expect(clientIp(request(undefined, { 'x-real-ip': '203.0.113.9' }), trust)).toBeUndefined();
  });
});

describe('clientIp with X-Forwarded-For', () => {
  const ip = (peer: string | undefined, forwardedFor: string | string[] | undefined, hops: number) =>
    clientIp(request(peer, forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor }), {
      TRUSTED_CLIENT_IP_HEADER: undefined,
      TRUSTED_PROXY_HOPS: hops,
    });

  it('uses the connection address and reads no header when no proxy is trusted', () => {
    expect(ip('198.51.100.7', '203.0.113.9', 0)).toBe('198.51.100.7');
    expect(ip('::ffff:127.0.0.1', '203.0.113.9', 0)).toBe('127.0.0.1');
    expect(
      clientIp(request('198.51.100.7', { 'x-real-ip': '203.0.113.9' }), {
        TRUSTED_CLIENT_IP_HEADER: undefined,
        TRUSTED_PROXY_HOPS: 0,
      }),
    ).toBe('198.51.100.7');
  });

  it('takes the address the proxy appended, behind one trusted hop', () => {
    expect(ip(web, '203.0.113.9', 1)).toBe('203.0.113.9');
  });

  it('ignores what the client wrote to the left of the trusted entry', () => {
    // The client sent `X-Forwarded-For: 1.1.1.1, 2.2.2.2`; the proxy appended the address it really came from.
    expect(ip(web, '1.1.1.1, 2.2.2.2, 203.0.113.9', 1)).toBe('203.0.113.9');
    expect(ip(web, ['1.1.1.1', '203.0.113.9'], 1)).toBe('203.0.113.9');
  });

  it('counts hops from the end of the header', () => {
    expect(ip(web, '1.1.1.1, 203.0.113.9, 10.0.0.2', 2)).toBe('203.0.113.9');
  });

  it('stops at the start of a header shorter than the trusted hops', () => {
    expect(ip(web, '203.0.113.9', 3)).toBe('203.0.113.9');
    expect(ip(web, undefined, 1)).toBe(normaliseIp(web));
    expect(ip(web, ' , ', 1)).toBe(normaliseIp(web));
  });

  it('stops at an entry that is not an IP address and keeps the trusted one before it', () => {
    expect(ip(web, '203.0.113.9:4711', 1)).toBe(normaliseIp(web));
    expect(ip(web, '1.1.1.1, unknown, 10.0.0.2', 3)).toBe('10.0.0.2');
  });

  it('has no address without a usable connection address', () => {
    expect(ip(undefined, '203.0.113.9', 1)).toBeUndefined();
  });
});

describe('normaliseIp', () => {
  it.each([
    [' 192.0.2.1 ', '192.0.2.1'],
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['::FFFF:c000:0201', '192.0.2.1'],
    ['2001:DB8::1', '2001:0db8:0000:0000:0000:0000:0000:0001'],
    ['2001:db8:0:0:0:0:0:1', '2001:0db8:0000:0000:0000:0000:0000:0001'],
    ['::1', '0000:0000:0000:0000:0000:0000:0000:0001'],
    ['::', '0000:0000:0000:0000:0000:0000:0000:0000'],
    ['fe80::1%eth0', 'fe80:0000:0000:0000:0000:0000:0000:0001'],
    ['64:ff9b::192.0.2.1', '0064:ff9b:0000:0000:0000:0000:c000:0201'],
  ])('writes %s as %s', (input, output) => {
    expect(normaliseIp(input)).toBe(output);
  });

  it.each(['', 'unknown', '192.0.2.256', '[::1]', '192.0.2.1:80', '1:2:3:4:5:6:7:8:9'])('refuses %j', (input) => {
    expect(normaliseIp(input)).toBeUndefined();
  });
});

describe('ipRateLimitSubject', () => {
  it('counts IPv4 by address and IPv6 by /64', () => {
    expect(ipRateLimitSubject('192.0.2.1')).toBe('192.0.2.1');
    const a = normaliseIp('2001:db8:1:2:aaaa::1') ?? '';
    const b = normaliseIp('2001:db8:1:2:bbbb::2') ?? '';
    const other = normaliseIp('2001:db8:1:3::1') ?? '';
    expect(ipRateLimitSubject(a)).toBe('2001:0db8:0001:0002::/64');
    expect(ipRateLimitSubject(b)).toBe(ipRateLimitSubject(a));
    expect(ipRateLimitSubject(other)).not.toBe(ipRateLimitSubject(a));
  });
});
