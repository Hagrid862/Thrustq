// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkSignedIn } from './check-signed-in';
import { markSignOutPending } from './sign-out-state';

const checkSession = vi.hoisted(() => vi.fn(async () => 'the session'));
vi.mock('./session-gate', () => ({ checkSession }));

const stubMe = (status: number) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}, { status }));
  vi.stubGlobal('fetch', fetch);
  // A 401 here redirects nowhere: this is where sign-in is.
  window.history.replaceState(null, '', '/sign-in');
  return fetch;
};

describe('checkSignedIn', () => {
  afterEach(() => {
    localStorage.clear();
    checkSession.mockClear();
    vi.unstubAllGlobals();
  });

  it('rejects without a session, and runs nothing of the session check', async () => {
    const fetch = stubMe(401);
    await expect(checkSignedIn()).rejects.toThrow();
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/auth/me', expect.objectContaining({ method: 'GET' }));
    expect(checkSession).not.toHaveBeenCalled();
  });

  it('runs the session check for someone signed in', async () => {
    stubMe(200);
    await expect(checkSignedIn()).resolves.toBe('the session');
    expect(checkSession).toHaveBeenCalledOnce();
  });

  it('leaves a sign-out still to finish to the session check, which ends the session first', async () => {
    const fetch = stubMe(200);
    markSignOutPending();
    await checkSignedIn();
    expect(fetch).not.toHaveBeenCalled();
    expect(checkSession).toHaveBeenCalledOnce();
  });
});
