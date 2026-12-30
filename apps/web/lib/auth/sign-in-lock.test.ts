// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { whileNobodySignsIn, whileSigningIn } from '../sync/identity-hint';

/** Web Locks as far as these two use it: one exclusive holder, or any number of shared ones, in order of asking. */
function lockManager() {
  let last: Promise<unknown> = Promise.resolve();
  let shared: Promise<unknown>[] = [];
  return {
    request(_name: string, options: LockOptions, run: () => Promise<unknown>) {
      const exclusive = options.mode !== 'shared';
      const after = exclusive ? Promise.allSettled([last, ...shared]) : last;
      // As the browser: a signal that fires before the lock is granted gives the request up.
      const givenUp = new Promise<never>((_, reject) => {
        options.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
      });
      const result = Promise.race([after, givenUp]).then(run);
      const done = result.catch(() => {});
      if (exclusive) {
        last = done;
        shared = [];
      } else shared.push(done);
      return result;
    },
  };
}

const later = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a sign-in and the deletions of other tabs', () => {
  it('run one after the other, in the order they were asked for', async () => {
    vi.stubGlobal('navigator', { locks: lockManager() });
    const steps: string[] = [];
    let end = () => {};
    const deleting = whileNobodySignsIn(async () => {
      steps.push('delete starts');
      await new Promise<void>((resolve) => {
        end = resolve;
      });
      steps.push('delete ends');
    });
    const signingIn = whileSigningIn(async () => {
      steps.push('sign-in');
    });
    const next = whileNobodySignsIn(async () => {
      steps.push('delete after');
    });
    await later();
    expect(steps).toEqual(['delete starts']);
    end();
    await Promise.all([deleting, signingIn, next]);
    expect(steps).toEqual(['delete starts', 'delete ends', 'sign-in', 'delete after']);
  });

  it('signs in anyway when the wait for a deletion is given up, and passes on what the sign-in throws', async () => {
    vi.stubGlobal('navigator', { locks: { request: () => Promise.reject(new DOMException('', 'AbortError')) } });
    await expect(whileSigningIn(async () => 'in')).resolves.toBe('in');
    vi.stubGlobal('navigator', { locks: lockManager() });
    await expect(whileSigningIn(() => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
  });

  it('does not keep other tabs waiting for a sign-in that never ends', async () => {
    const wait = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(wait.signal);
    vi.stubGlobal('navigator', { locks: lockManager() });
    void whileSigningIn(() => new Promise(() => {}));
    let ran = false;
    const deleting = whileNobodySignsIn(async () => {
      ran = true;
    });
    await later();
    expect(ran).toBe(false);
    wait.abort();
    await deleting;
    expect(ran).toBe(true);
  });

  it('runs both without Web Locks', async () => {
    vi.stubGlobal('navigator', {});
    await expect(whileSigningIn(async () => 1)).resolves.toBe(1);
    await expect(whileNobodySignsIn(async () => 2)).resolves.toBe(2);
  });
});
