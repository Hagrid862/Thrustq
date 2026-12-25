import { createECDH, createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encryptPushMessage, usableSubscriptionKeys, vapidAuthorization, vapidKeys } from './web-push.js';

const bytes = (value: string) => Buffer.from(value, 'base64url');

/** A fresh pair in the shape `.env` holds it. */
function pair() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: ecdh.getPublicKey('base64url'), privateKey: ecdh.getPrivateKey('base64url') };
}

describe('encryptPushMessage', () => {
  // RFC 8291, appendix A.
  const keys = {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  };

  it('writes the body of the RFC’s example, byte for byte', () => {
    const body = encryptPushMessage(Buffer.from('When I grow up, I want to be a watermelon'), keys, {
      privateKey: bytes('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
      salt: bytes('DGv6ra1nlYgDCS1FRnbzlw'),
    });
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('uses a new key pair and salt for every message', () => {
    const first = encryptPushMessage(Buffer.from('same'), keys);
    const second = encryptPushMessage(Buffer.from('same'), keys);
    expect(first.subarray(0, 16)).not.toEqual(second.subarray(0, 16));
    expect(first.subarray(21, 86)).not.toEqual(second.subarray(21, 86));
  });

  it('takes only a point of the curve and a 16-byte secret', () => {
    expect(usableSubscriptionKeys(keys)).toBe(true);
    expect(usableSubscriptionKeys({ ...keys, p256dh: `B${'A'.repeat(86)}` })).toBe(false);
    expect(usableSubscriptionKeys({ ...keys, auth: 'short' })).toBe(false);
  });
});

describe('VAPID', () => {
  it('signs a token for the push service’s origin, that the public key verifies', () => {
    const made = pair();
    const keys = vapidKeys(made.publicKey, made.privateKey, 'mailto:admin@example.com');
    if (!keys) throw new Error('The pair was refused');
    const now = new Date('2027-01-01T00:00:00Z');
    const header = vapidAuthorization(keys, 'https://push.example.com/send/abc?x=1', now);
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? [];
    expect(key).toBe(made.publicKey);
    const [head, claims, signature] = String(token).split('.');
    expect(JSON.parse(bytes(String(head)).toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(bytes(String(claims)).toString())).toEqual({
      aud: 'https://push.example.com',
      exp: now.getTime() / 1000 + 12 * 60 * 60,
      sub: 'mailto:admin@example.com',
    });
    const point = bytes(made.publicKey);
    const publicKey = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: point.subarray(1, 33).toString('base64url'),
        y: point.subarray(33).toString('base64url'),
      },
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        bytes(String(signature)),
      ),
    ).toBe(true);
  });

  it('refuses keys that are no pair', () => {
    const one = pair();
    expect(vapidKeys(one.publicKey, pair().privateKey, 'mailto:a@example.com')).toBeNull();
    expect(vapidKeys('AAAA', one.privateKey, 'mailto:a@example.com')).toBeNull();
    expect(vapidKeys(one.publicKey, '', 'mailto:a@example.com')).toBeNull();
  });
});
