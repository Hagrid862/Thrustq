import { createHash, randomBytes } from 'node:crypto';

// The token of an invitation link (ADR 0003). The raw value exists only in the link the owner copies or the email the
// worker sends: the database keeps its SHA-256, and the token is long and random, so a plain hash is enough.

/** 32 random bytes as base64url: 43 URL-safe characters, 256 bits. */
export function createInvitationToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashInvitationToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
