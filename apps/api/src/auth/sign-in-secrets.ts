import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// The link token and the sign-in code of one sign-in email (D16, ADR 0003). Everything comes from `node:crypto`.
// The raw values exist only in the email: the database keeps `hashSignInToken` and `signInCodeHmac` of them.
// The confirmation (#81) hashes what the person sends the same way and compares with `sameDigest`.

/** 32 random bytes as base64url: 43 URL-safe characters, 256 bits. */
export function createSignInToken(): string {
  return randomBytes(32).toString('base64url');
}

/** 6 uniformly random digits, leading zeros kept. */
export function createSignInCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** SHA-256 of the token's text. The token is long and random, so a plain hash is enough. */
export function hashSignInToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/**
 * HMAC-SHA-256 of the code. A 6-digit code has only a million values, so a plain hash would be reversed at once;
 * without the key, the stored value says nothing.
 */
export function signInCodeHmac(key: Buffer, code: string): Buffer {
  return createHmac('sha256', key).update(code, 'utf8').digest();
}

/** Compares two digests in constant time. */
export function sameDigest(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
