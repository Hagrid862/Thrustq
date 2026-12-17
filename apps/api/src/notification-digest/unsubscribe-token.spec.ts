import { hkdfSync, randomUUID } from 'node:crypto';
import { notificationTypeSchema } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { deriveUnsubscribeKey, signUnsubscribeToken, verifyUnsubscribeToken } from './unsubscribe-token.js';

const secret = 'test-only-sign-in-code-secret-0123456789';
const key = deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: secret });
const userId = randomUUID();
const workspaceId = randomUUID();

describe('the unsubscribe token', () => {
  it('names one person, workspace and type, and gives them back', () => {
    const token = signUnsubscribeToken(key, { userId, workspaceId, type: 'mentioned' });
    expect(token).toMatch(/^v1\.[\w-]{36}\.[\w-]{36}\.mentioned\.[\w-]{43}$/);
    expect(verifyUnsubscribeToken(key, token)).toEqual({ userId, workspaceId, type: 'mentioned' });
    const all = signUnsubscribeToken(key, { userId, workspaceId: 'all', type: 'all' });
    expect(verifyUnsubscribeToken(key, all)).toEqual({ userId, workspaceId: 'all', type: 'all' });
  });

  it('is the same every time, so a link in an old email still works', () => {
    const scope = { userId, workspaceId, type: 'assigned' } as const;
    expect(signUnsubscribeToken(key, scope)).toBe(signUnsubscribeToken(key, scope));
    expect(signUnsubscribeToken(deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: secret }), scope)).toBe(
      signUnsubscribeToken(key, scope),
    );
  });

  it('cannot be turned into the link of another person, workspace or type', () => {
    const token = signUnsubscribeToken(key, { userId, workspaceId, type: 'assigned' });
    const [version, user, workspace, type, mac] = token.split('.') as [string, string, string, string, string];
    const other = randomUUID();
    const forged = [
      [version, other, workspace, type, mac],
      [version, user, other, type, mac],
      [version, user, 'all', type, mac],
      [version, user, workspace, 'mentioned', mac],
      [version, user, workspace, 'all', mac],
      [version, user, 'all', 'all', mac],
    ].map((parts) => parts.join('.'));
    for (const token of forged) expect(verifyUnsubscribeToken(key, token)).toBeNull();
    // Every type: no link of one type is valid for another.
    for (const from of notificationTypeSchema.options) {
      const made = signUnsubscribeToken(key, { userId, workspaceId, type: from });
      for (const to of notificationTypeSchema.options.filter((type) => type !== from)) {
        expect(verifyUnsubscribeToken(key, made.replace(`.${from}.`, `.${to}.`))).toBeNull();
      }
    }
  });

  it('is refused under another secret', () => {
    const token = signUnsubscribeToken(key, { userId, workspaceId, type: 'assigned' });
    expect(verifyUnsubscribeToken(deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: `${secret}x` }), token)).toBeNull();
  });

  it('is refused when it is cut, padded, or not a token', () => {
    const token = signUnsubscribeToken(key, { userId, workspaceId, type: 'assigned' });
    const [version, user, workspace, type, mac] = token.split('.') as [string, string, string, string, string];
    const bad = [
      '',
      'v1',
      token.slice(0, -1),
      `${token}A`,
      `${token}.extra`,
      [version, user, workspace, type, `${mac}=`].join('.'),
      [version, user, workspace, type, mac.toUpperCase()].join('.'),
      ['v2', user, workspace, type, mac].join('.'),
      [version, user.toUpperCase(), workspace, type, mac].join('.'),
      [version, 'not-a-uuid', workspace, type, mac].join('.'),
      [version, user, workspace, 'unknown_type', mac].join('.'),
      [version, user, workspace, type, ''].join('.'),
    ];
    for (const value of bad) expect(verifyUnsubscribeToken(key, value)).toBeNull();
  });

  it('uses a key of its own, not the secret and not a key derived for another purpose', () => {
    expect(key).toHaveLength(32);
    expect(key.equals(Buffer.from(secret))).toBe(false);
    const other = Buffer.from(hkdfSync('sha256', Buffer.from(secret), Buffer.alloc(0), 'thrustq webhook v1', 32));
    expect(key.equals(other)).toBe(false);
    const scope = { userId, workspaceId, type: 'assigned' } as const;
    expect(verifyUnsubscribeToken(other, signUnsubscribeToken(key, scope))).toBeNull();
  });

  it('is a random key per process when there is no secret, as the sign-in codes have', () => {
    const one = deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: undefined });
    const two = deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: undefined });
    expect(one).toHaveLength(32);
    expect(one.equals(two)).toBe(false);
  });
});
