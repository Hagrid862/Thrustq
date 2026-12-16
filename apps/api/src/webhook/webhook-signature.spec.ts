import { describe, expect, it } from 'vitest';
import { signatureHeader, signatureOf, verifySignature } from './webhook-signature.js';

// The vectors were computed outside this code (Python's hmac and hashlib), so the scheme is checked against another
// implementation, and the guide's Node example is the same computation.

const SECRET = 'whsec_wzWc0dW5mT6Yb7p2uQ3hXkLqR9sVnE4aJ8fGtHyU1Z0';
const T = 1_700_000_000;

describe('the webhook signature', () => {
  it.each([
    [
      '{"id":"0191f3a0-7d2c-7a31-9a52-5b1d3c9e8f10","type":"issue.created"}',
      'ee47c8f6b3512a672ac300f2645fef560d55183e0848d6eea3955331417a2666',
    ],
    ['', '58e6b35abb18826a996342cc837adf7630e1b5ae5638b164c922b9b481857d85'],
    ['{"title":"Café ☕"}', '4c5f2c7f4b44bbf7a53c9f3fbf5fdbc76f3ba52810afdd0e24ab8062261c8b77'],
  ])('is the HMAC-SHA256 of "t.body" for %j', (body, expected) => {
    expect(signatureOf(SECRET, T, body)).toBe(expected);
    expect(signatureHeader(SECRET, T, body)).toBe(`t=${T},v1=${expected}`);
  });

  it('depends on the secret, the time and the body', () => {
    const base = signatureOf(SECRET, T, '{"a":1}');
    expect(signatureOf(`whsec_other${SECRET.slice(10)}`, T, '{"a":1}')).toBe(
      '25d61b099c8f5ccbebc07a15d93e470434ca82128ea55c56dbac157838bd994c',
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
