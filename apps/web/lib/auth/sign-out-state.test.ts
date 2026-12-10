// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { confirmWithCode } from './sign-in-confirm';
import { clearSignOutPending, isSignOutPending, markSignOutPending } from './sign-out-state';

describe('the sign-out mark', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('is set, read and cleared', () => {
    expect(isSignOutPending()).toBe(false);
    markSignOutPending();
    expect(isSignOutPending()).toBe(true);
    clearSignOutPending();
    expect(isSignOutPending()).toBe(false);
  });

  it('is simply absent when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => markSignOutPending()).not.toThrow();
    expect(isSignOutPending()).toBe(false);
    expect(() => clearSignOutPending()).not.toThrow();
  });

  it('is cleared by a new sign-in, so a late retry never revokes the new session', async () => {
    markSignOutPending();
    const api = createApiClient({
      fetch: async () => Response.json({ status: 'signed_in', redirectPath: null }),
    });
    const outcome = await confirmWithCode('ana@example.com', '123456', api);
    expect(outcome.kind).toBe('signed-in');
    expect(isSignOutPending()).toBe(false);
  });

  it('survives a sign-in that did not work', async () => {
    markSignOutPending();
    const api = createApiClient({ fetch: async () => Response.json({ status: 'wrong_code' }) });
    await confirmWithCode('ana@example.com', '123456', api);
    expect(isSignOutPending()).toBe(true);
  });
});
