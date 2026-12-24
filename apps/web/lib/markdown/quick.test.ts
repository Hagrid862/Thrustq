// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSignOutPending, markSignOutPending } from '../auth/sign-out-state';
import { clearIdentityHints, writeIdentityHint } from '../sync/identity-hint';

const KEY = 'thrustq-quick-markdown';
const ada = { userId: 'ada', workspaceId: 'acme' };
const ben = { userId: 'ben', workspaceId: 'acme' };

/** The module as a tab has it: who it first saw is kept until the page is loaded again. */
let quick: typeof import('./quick');
const reload = async () => {
  vi.resetModules();
  quick = await import('./quick');
};
const signIn = (identity: typeof ada) => {
  clearIdentityHints();
  writeIdentityHint('acme', identity);
};

beforeEach(async () => {
  localStorage.clear();
  signIn(ada);
  await reload();
});

afterEach(() => vi.restoreAllMocks());

describe('quick texts', () => {
  it('are known again after a reload, and no text is stored', async () => {
    quick.rememberQuick('a private note');
    expect(quick.isQuick('a private note')).toBe(true);
    expect(quick.isQuick('a private nott')).toBe(false);
    expect(localStorage.getItem(KEY)).not.toContain('private');
    await reload();
    expect(quick.isQuick('a private note')).toBe(true);
  });

  it('are forgotten, the oldest first, past a few hundred', () => {
    for (let i = 0; i <= 500; i++) quick.rememberQuick(`text ${i}`);
    expect(quick.isQuick('text 0')).toBe(false);
    expect(quick.isQuick('text 1')).toBe(true);
    expect(quick.isQuick('text 500')).toBe(true);
  });

  it('are kept for their person and dropped for anyone else', () => {
    quick.rememberQuick('a');
    quick.forgetQuick([ada]);
    expect(quick.isQuick('a')).toBe(true);
    quick.forgetQuick([ben]);
    expect(localStorage.getItem(KEY)).toBeNull();
    quick.rememberQuick('a');
    quick.forgetQuick();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('are not read by another person, who starts a list of their own', async () => {
    quick.rememberQuick('a');
    signIn(ben);
    await reload();
    expect(quick.isQuick('a')).toBe(false);
    quick.rememberQuick('b');
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}').texts).toHaveLength(1);
  });

  it('are not written by a parse that ends while the person signs out, or after', () => {
    quick.seeReader();
    markSignOutPending();
    quick.rememberQuick('a');
    clearIdentityHints();
    clearSignOutPending();
    quick.rememberQuick('a');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('are not written by an old tab once someone else signs in from another', () => {
    quick.rememberQuick('a');
    // The other tab: signs out, then someone else signs in.
    quick.forgetQuick();
    signIn(ben);
    quick.rememberQuick('b');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('are nothing without a person, or without storage', () => {
    clearIdentityHints();
    quick.rememberQuick('a');
    expect(localStorage.getItem(KEY)).toBeNull();
    signIn(ada);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    quick.rememberQuick('a');
    expect(quick.isQuick('a')).toBe(false);
  });
});
