// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  forgetInvitationToken,
  invitationTokenFromHash,
  invitePath,
  pendingInvitationKey,
  readInvitationToken,
  rememberInvitationToken,
} from './pending';

const token = `${'a'.repeat(40)}-_b`;

describe('invitationTokenFromHash', () => {
  it('reads the token of the link', () => {
    expect(invitationTokenFromHash(`#token=${token}`)).toBe(token);
  });

  it.each(['', '#', '#token=', '#token=short', `#other=${token}`])('finds none in %j', (hash) => {
    expect(invitationTokenFromHash(hash)).toBeUndefined();
  });
});

describe('the kept token', () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('is the invitation page the sign-in comes back to', () => {
    expect(invitePath).toBe('/invite');
  });

  it('is kept, read back and forgotten', () => {
    expect(readInvitationToken()).toBeUndefined();
    rememberInvitationToken(token);
    expect(readInvitationToken()).toBe(token);
    forgetInvitationToken();
    expect(readInvitationToken()).toBeUndefined();
  });

  it('reads nothing that is not a token', () => {
    for (const value of [
      'not a token',
      'null',
      '{}',
      JSON.stringify({ token, savedAt: 'x' }),
      JSON.stringify({ token: 'short', savedAt: Date.now() }),
    ]) {
      window.localStorage.setItem(pendingInvitationKey, value);
      expect(readInvitationToken()).toBeUndefined();
    }
  });

  it('stops reading a token after an invitation could have lived', () => {
    const day = 24 * 60 * 60 * 1000;
    rememberInvitationToken(token, 1_000_000);
    expect(readInvitationToken(1_000_000 + 6 * day)).toBe(token);
    expect(readInvitationToken(1_000_000 + 8 * day)).toBeUndefined();
    expect(readInvitationToken(1_000_000 - day)).toBeUndefined();
  });

  it('never throws when storage does', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => rememberInvitationToken(token)).not.toThrow();
    expect(readInvitationToken()).toBeUndefined();
    expect(() => forgetInvitationToken()).not.toThrow();
  });
});
