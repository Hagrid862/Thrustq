import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { WEBHOOK_SECRET_PREFIX } from '@thrustq/shared';
import type { Config } from '../config/config.js';

// The signing secret of a webhook (#440, P14). It has to be read again at every delivery (#443) to sign the body, so
// unlike a token it cannot be a hash: it is stored encrypted, and the key is derived from `SIGN_IN_CODE_SECRET`.
//
//   secret_encrypted = 0x01 | IV (12 bytes) | AES-256-GCM ciphertext | tag (16 bytes)
//
// - The key is derived with HKDF-SHA-256 from `SIGN_IN_CODE_SECRET` and a purpose of its own (`KEY_PURPOSE`), so no new
//   variable is needed and it is a different key from the sign-in code key (the secret itself) and from the
//   unsubscribe key (`notification-digest/unsubscribe-token.ts`). Leaking one derived key gives neither the others nor
//   the secret.
// - GCM authenticates the bytes, and the webhook's id is the additional data: a ciphertext copied into another webhook's
//   row does not decrypt, and one that was changed does not either.
// - Rotating `SIGN_IN_CODE_SECRET` changes the key, so every stored secret stops decrypting: that is P14's "rotating that
//   variable means rotating every webhook secret". `decryptWebhookSecret` then returns null, and the owner makes a new
//   secret with the rotation endpoint. Nothing here logs a secret, a key or a ciphertext.

/** Separates this key from every other key derived from the same secret. Change the version and every secret stops. */
const KEY_PURPOSE = 'thrustq webhook-secret v1';
/** Inside the additional data, so the same bytes can never authenticate as another kind of message. */
const AAD_LABEL = 'thrustq-webhook-secret-v1';
const VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** Injection token of the 32-byte key. One provider, so the code that makes secrets and the code that reads them agree. */
export const WEBHOOK_SECRET_KEY = Symbol('WEBHOOK_SECRET_KEY');

/**
 * The key, from `SIGN_IN_CODE_SECRET`. Production requires the secret. Elsewhere, without it, one random key per
 * process: secrets made before a restart stop decrypting, like the sign-in codes stop matching.
 */
export function deriveWebhookSecretKey(config: Pick<Config, 'SIGN_IN_CODE_SECRET'>): Buffer {
  const secret = config.SIGN_IN_CODE_SECRET;
  if (!secret) return randomBytes(32);
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), KEY_PURPOSE, 32));
}

/** `whsec_` and 32 random bytes as base64url: 256 bits. */
export function createWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(32).toString('base64url')}`;
}

const aad = (webhookId: string) => Buffer.from(`${AAD_LABEL}\u0000${webhookId}`, 'utf8');

/** The form that is stored for `secret` of the webhook `webhookId`. A new IV every time, so a rotation never repeats. */
export function encryptWebhookSecret(key: Buffer, webhookId: string, secret: string): Buffer {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LENGTH });
  cipher.setAAD(aad(webhookId));
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.of(VERSION), iv, body, cipher.getAuthTag()]);
}

/**
 * The secret of the webhook, or null when `stored` is not something this key made for this webhook: another key (the
 * variable was rotated), another webhook's row, an unknown version or damaged bytes. Never throws. For the delivery
 * (#443), which signs with it and must never log it.
 */
export function decryptWebhookSecret(key: Buffer, webhookId: string, stored: Buffer): string | null {
  if (stored.length < 1 + IV_LENGTH + TAG_LENGTH || stored[0] !== VERSION) return null;
  try {
    const iv = stored.subarray(1, 1 + IV_LENGTH);
    const tag = stored.subarray(stored.length - TAG_LENGTH);
    const body = stored.subarray(1 + IV_LENGTH, stored.length - TAG_LENGTH);
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LENGTH });
    decipher.setAAD(aad(webhookId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
