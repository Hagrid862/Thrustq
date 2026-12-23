// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetQuick, isQuick, rememberQuick } from './quick';

const KEY = 'thrustq-quick-markdown';

afterEach(() => {
  forgetQuick();
  vi.restoreAllMocks();
});

describe('quick texts', () => {
  it('are known again after the module is loaded anew, as after a reload, and no text is stored', async () => {
    rememberQuick('a private note');
    expect(isQuick('a private note')).toBe(true);
    expect(isQuick('a private nott')).toBe(false);
    expect(localStorage.getItem(KEY)).not.toContain('private');
    vi.resetModules();
    expect((await import('./quick')).isQuick('a private note')).toBe(true);
  });

  it('are forgotten, the oldest first, past a few hundred', () => {
    for (let i = 0; i <= 500; i++) rememberQuick(`text ${i}`);
    expect(isQuick('text 0')).toBe(false);
    expect(isQuick('text 1')).toBe(true);
    expect(isQuick('text 500')).toBe(true);
    forgetQuick();
    expect(isQuick('text 500')).toBe(false);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('do without storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    rememberQuick('a');
    expect(isQuick('a')).toBe(true);
  });
});
