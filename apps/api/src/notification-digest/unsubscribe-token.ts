import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { type NotificationType, notificationTypeSchema } from '@thrustq/shared';
import type { Config } from '../config/config.js';

// The signed link of the one-click unsubscribe (#445, P11, RFC 8058). It has to work without signing in, so the token is
// the only proof: it names a person, a scope and a MAC that only the API can make.
//
//   v1.<user id>.<workspace id | all>.<type | all>.<MAC>
//
// - The MAC is HMAC-SHA-256 over a fixed label and the three fields, so changing the person, the workspace or the type
//   changes the MAC: a link for one switch cannot be turned into a link for another person's, or another type's.
// - The key is derived with HKDF-SHA-256 from `SIGN_IN_CODE_SECRET` and a purpose of its own (`KEY_PURPOSE`), so no
//   new variable is needed and the HMAC key of sign-in codes (the secret itself) and the key of the webhooks (#440,
//   another purpose) are different keys. Leaking one derived key does not give the others, or the secret.
// - The token has no expiry. That is a choice of #445, not a rule of P11 (which only asks for a one-click unsubscribe in
//   every email): an unsubscribe link should keep working for as long as the email exists. Using it twice is harmless,
//   since all it does is turn email switches off, and whoever holds a forwarded email can do no more than that.
// - What it can do is small by design: turn the email switch of a type (or of every type) off. It never reads anything.

/** Separates this key from every other key derived from the same secret. Change the version and every old link stops. */
const KEY_PURPOSE = 'thrustq notification-unsubscribe v1';
/** Inside the MAC input, so the same bytes can never be a valid MAC of another kind of message. */
const MAC_LABEL = 'thrustq-notification-unsubscribe-v1';

/** Injection token of the 32-byte key. One provider, so the job that makes links and the route that checks them agree. */
export const UNSUBSCRIBE_KEY = Symbol('UNSUBSCRIBE_KEY');

/**
 * What a link may turn off: the email switch of `type` (every type for `'all'`) in `workspaceId` (every workspace the
 * person is in for `'all'`).
 */
export interface UnsubscribeScope {
  readonly userId: string;
  readonly workspaceId: string | 'all';
  readonly type: NotificationType | 'all';
}

/**
 * The key, from `SIGN_IN_CODE_SECRET`. Production requires the secret. Elsewhere, without it, one random key per
 * process: links in emails sent before a restart stop working, like the sign-in codes do.
 */
export function deriveUnsubscribeKey(config: Pick<Config, 'SIGN_IN_CODE_SECRET'>): Buffer {
  const secret = config.SIGN_IN_CODE_SECRET;
  if (!secret) return randomBytes(32);
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), KEY_PURPOSE, 32));
}

const mac = (key: Buffer, scope: UnsubscribeScope): Buffer =>
  createHmac('sha256', key)
    .update([MAC_LABEL, scope.userId, scope.workspaceId, scope.type].join('\u0000'), 'utf8')
    .digest();

/** The token for `scope`. The caller passes UUIDs and a known type: nothing else can contain a `.`. */
export function signUnsubscribeToken(key: Buffer, scope: UnsubscribeScope): string {
  return ['v1', scope.userId, scope.workspaceId, scope.type, mac(key, scope).toString('base64url')].join('.');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The scope of a genuine token, or null for anything else. Never throws; compares the MAC in constant time. */
export function verifyUnsubscribeToken(key: Buffer, token: string): UnsubscribeScope | null {
  const parts = token.split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const [, userId, workspaceId, type, signature] = parts as [string, string, string, string, string];
  if (!UUID.test(userId) || !(workspaceId === 'all' || UUID.test(workspaceId))) return null;
  const parsedType = type === 'all' ? ('all' as const) : notificationTypeSchema.safeParse(type).data;
  if (parsedType === undefined) return null;
  const scope: UnsubscribeScope = { userId, workspaceId, type: parsedType };
  const given = Buffer.from(signature, 'base64url');
  const expected = mac(key, scope);
  // A signature that is not base64url of 32 bytes, or has another encoding of the same bytes, is not the one we made.
  if (given.length !== expected.length || given.toString('base64url') !== signature) return null;
  return timingSafeEqual(given, expected) ? scope : null;
}
