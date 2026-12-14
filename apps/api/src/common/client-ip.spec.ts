import { describe, expect, it } from 'vitest';
import { clientIp, ipRateLimitSubject, normaliseIp } from './client-ip.js';

const web = 'fd12:3456:789a::5'; // `web` on Railway's private network: the API's peer.

describe('clientIp', () => {
  it('uses the connection address and ignores the header when no proxy is trusted', () => {
    expect(clientIp('198.51.100.7', '203.0.113.9', 0)).toBe('198.51.100.7');
    expect(clientIp('::ffff:127.0.0.1', '203.0.113.9', 0)).toBe('127.0.0.1');
  });

  it("takes the address the edge wrote, behind one trusted hop (Railway's chain)", () => {
    expect(clientIp(web, '203.0.113.9', 1)).toBe('203.0.113.9');
  });

  it('ignores what the client wrote to the left of the trusted entry', () => {
    // The client sent `X-Forwarded-For: 1.1.1.1, 2.2.2.2`; the edge appended the address it really came from.
    expect(clientIp(web, '1.1.1.1, 2.2.2.2, 203.0.113.9', 1)).toBe('203.0.113.9');
    expect(clientIp(web, ['1.1.1.1', '203.0.113.9'], 1)).toBe('203.0.113.9');
  });

  it('counts hops from the end of the header', () => {
    expect(clientIp(web, '1.1.1.1, 203.0.113.9, 10.0.0.2', 2)).toBe('203.0.113.9');
  });

  it('stops at the start of a header shorter than the trusted hops', () => {
    expect(clientIp(web, '203.0.113.9', 3)).toBe('203.0.113.9');
    expect(clientIp(web, undefined, 1)).toBe(normaliseIp(web));
    expect(clientIp(web, ' , ', 1)).toBe(normaliseIp(web));
  });

  it('stops at an entry that is not an IP address and keeps the trusted one before it', () => {
    expect(clientIp(web, '203.0.113.9:4711', 1)).toBe(normaliseIp(web));
    expect(clientIp(web, '1.1.1.1, unknown, 10.0.0.2', 3)).toBe('10.0.0.2');
  });

  it('has no address without a usable connection address', () => {
    expect(clientIp(undefined, '203.0.113.9', 1)).toBeUndefined();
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
