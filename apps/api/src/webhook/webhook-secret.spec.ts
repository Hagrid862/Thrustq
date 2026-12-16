import { randomBytes } from 'node:crypto';
import { WEBHOOK_SECRET_PATTERN } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import {
  createWebhookSecret,
  decryptWebhookSecret,
  deriveWebhookSecretKey,
  encryptWebhookSecret,
} from './webhook-secret.js';

const SECRET = 'test-only-sign-in-code-secret-0123456789';
const ID = '0193f500-0000-7000-8000-000000000001';
const OTHER_ID = '0193f500-0000-7000-8000-000000000002';

describe('the signing secret', () => {
  it('is whsec_ and 32 random bytes as base64url, different every time', () => {
    const first = createWebhookSecret();
    expect(first).toMatch(WEBHOOK_SECRET_PATTERN);
    expect(first).toHaveLength(49);
    expect(createWebhookSecret()).not.toBe(first);
  });
});

describe('the key of the secrets', () => {
  it('is 32 bytes derived from SIGN_IN_CODE_SECRET: the same every time, and not the secret nor another purpose’s key', () => {
    const key = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: SECRET });
    expect(key).toHaveLength(32);
    expect(deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: SECRET }).equals(key)).toBe(true);
    expect(key.equals(Buffer.from(SECRET, 'utf8').subarray(0, 32))).toBe(false);
    expect(deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: `${SECRET}x` }).equals(key)).toBe(false);
  });

  it('is a random key per process without the variable (development and tests only; production requires it)', () => {
    const first = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: undefined });
    expect(first).toHaveLength(32);
    expect(deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: undefined }).equals(first)).toBe(false);
  });
});

describe('the stored form of a secret', () => {
  const key = deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: SECRET });

  it('decrypts to the secret, and shows nothing of it', () => {
    const secret = createWebhookSecret();
    const stored = encryptWebhookSecret(key, ID, secret);
    expect(stored[0]).toBe(1);
    expect(stored).toHaveLength(1 + 12 + secret.length + 16);
    expect(stored.toString('latin1')).not.toContain(secret);
    expect(stored.toString('latin1')).not.toContain('whsec_');
    expect(decryptWebhookSecret(key, ID, stored)).toBe(secret);
  });

  it('has a new IV every time: the same secret is never stored as the same bytes', () => {
    const secret = createWebhookSecret();
    expect(encryptWebhookSecret(key, ID, secret).equals(encryptWebhookSecret(key, ID, secret))).toBe(false);
  });

  it('does not decrypt with another key: rotating SIGN_IN_CODE_SECRET rotates every webhook secret (P14)', () => {
    const stored = encryptWebhookSecret(key, ID, createWebhookSecret());
    expect(
      decryptWebhookSecret(deriveWebhookSecretKey({ SIGN_IN_CODE_SECRET: `${SECRET}-new` }), ID, stored),
    ).toBeNull();
  });

  it('does not decrypt for another webhook: a ciphertext copied into another row is refused', () => {
    expect(decryptWebhookSecret(key, OTHER_ID, encryptWebhookSecret(key, ID, createWebhookSecret()))).toBeNull();
  });

  it('refuses damaged bytes, a wrong version and a short value, without throwing', () => {
    const stored = encryptWebhookSecret(key, ID, createWebhookSecret());
    for (const index of [0, 1, 12, 13, stored.length - 1]) {
      const damaged = Buffer.from(stored);
      damaged[index] = (damaged[index] ?? 0) ^ 1;
      expect(decryptWebhookSecret(key, ID, damaged), `byte ${index}`).toBeNull();
    }
    expect(decryptWebhookSecret(key, ID, stored.subarray(0, stored.length - 1))).toBeNull();
    expect(decryptWebhookSecret(key, ID, Buffer.alloc(0))).toBeNull();
    expect(decryptWebhookSecret(key, ID, randomBytes(64))).toBeNull();
  });
});
