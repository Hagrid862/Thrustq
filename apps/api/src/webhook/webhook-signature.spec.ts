import { describe, expect, it } from 'vitest';
import { signatureHeader, signatureOf, verifySignature } from './webhook-signature.js';

// The vectors were computed outside this code (Python's hmac and hashlib), so the scheme is checked against another
// implementation, and the guide's Node example is the same computation.

const SECRET = 'whsec_test_secret_not_real';
const T = 1_700_000_000;

describe('the webhook signature', () => {
  it.each([
    [
      '{"id":"0191f3a0-7d2c-7a31-9a52-5b1d3c9e8f10","type":"issue.created"}',
      '8c6b53cc6fc6c3667b48174c88c28bf9edb9bf8c0d2f134b74c2b0f610fb1a46',
    ],
    ['', '938d926d32ee19d1afadb74f7ab27a6058d04c6c40b9a5d1304fba09aa3d7f55'],
    ['{"title":"Café ☕"}', 'c008d2da2ceed8c7a406d90b7b7d40d326568452ae18a58bc797788922cdf7f4'],
  ])('is the HMAC-SHA256 of "t.body" for %j', (body, expected) => {
    expect(signatureOf(SECRET, T, body)).toBe(expected);
    expect(signatureHeader(SECRET, T, body)).toBe(`t=${T},v1=${expected}`);
  });

  it('depends on the secret, the time and the body', () => {
    const base = signatureOf(SECRET, T, '{"a":1}');
    expect(signatureOf(`whsec_other${SECRET.slice(10)}`, T, '{"a":1}')).toBe(
      'f302b8fa580bcdaae87566b10ae326f8e59534c5406724e964d8e26aca2000e9',
    );
    expect(signatureOf(SECRET, T + 1, '{"a":1}')).not.toBe(base);
    expect(signatureOf(SECRET, T, '{"a":2}')).not.toBe(base);
  });

  describe('verification, as a receiver does it', () => {
    const body = '{"id":"x","type":"issue.created"}';
    const header = signatureHeader(SECRET, T, body);

    it('accepts the signature of the body it received, inside the tolerance', () => {
      expect(verifySignature(SECRET, header, body, T)).toBe(true);
      expect(verifySignature(SECRET, header, body, T + 299)).toBe(true);
    });

    it('refuses a body that changed, a wrong secret, an old request and a malformed header', () => {
      expect(verifySignature(SECRET, header, `${body} `, T)).toBe(false);
      expect(verifySignature(`${SECRET}x`, header, body, T)).toBe(false);
      expect(verifySignature(SECRET, header, body, T + 301)).toBe(false);
      expect(verifySignature(SECRET, header, body, T - 301)).toBe(false);
      for (const bad of ['', 'v1=abc', `t=${T}`, `t=abc,v1=00`, `t=${T},v1=zz`, `t=${T},v1=`]) {
        expect(verifySignature(SECRET, bad, body, T)).toBe(false);
      }
    });

    it('takes any v1 value of the header, so a later scheme can add its own', () => {
      const good = signatureOf(SECRET, T, body);
      expect(verifySignature(SECRET, `t=${T},v2=00,v1=${'0'.repeat(64)},v1=${good}`, body, T)).toBe(true);
    });
  });
});
