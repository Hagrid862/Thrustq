import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { Config } from '../config/config.js';

// The source's token while an import needs it (docs/guides/import-in-app.md#tokens). It has to be read again by the
// background job, so it can't be a hash: it is stored encrypted, as a webhook's secret is (`webhook-secret.ts`), with a
// key of its own derived from `SIGN_IN_CODE_SECRET`.
//
//   token_encrypted = 0x01 | IV (12 bytes) | AES-256-GCM ciphertext | tag (16 bytes)
//
// The import's id is the additional data, so a ciphertext copied into another row does not decrypt. Nothing here logs
// a token, a key or a ciphertext.

const KEY_PURPOSE = 'thrustq import-token v1';
const AAD_LABEL = 'thrustq-import-token-v1';
const VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export const IMPORT_TOKEN_KEY = Symbol('IMPORT_TOKEN_KEY');

/**
 * Production requires `SIGN_IN_CODE_SECRET`. Elsewhere, without it, one random key per process: an import left over
 * from before a restart can't be continued.
 */
export function deriveImportTokenKey(config: Pick<Config, 'SIGN_IN_CODE_SECRET'>): Buffer {
  const secret = config.SIGN_IN_CODE_SECRET;
  if (!secret) return randomBytes(32);
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), KEY_PURPOSE, 32));
}

const aad = (importId: string) => Buffer.from(`${AAD_LABEL}\u0000${importId}`, 'utf8');

export function encryptImportToken(key: Buffer, importId: string, token: string): Buffer {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LENGTH });
  cipher.setAAD(aad(importId));
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.of(VERSION), iv, body, cipher.getAuthTag()]);
}

/** The token, or null when `stored` is not something this key made for this import. Never throws. */
export function decryptImportToken(key: Buffer, importId: string, stored: Buffer): string | null {
  if (stored.length < 1 + IV_LENGTH + TAG_LENGTH || stored[0] !== VERSION) return null;
  try {
    const iv = stored.subarray(1, 1 + IV_LENGTH);
    const tag = stored.subarray(stored.length - TAG_LENGTH);
    const body = stored.subarray(1 + IV_LENGTH, stored.length - TAG_LENGTH);
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LENGTH });
    decipher.setAAD(aad(importId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
