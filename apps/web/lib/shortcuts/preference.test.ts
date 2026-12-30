// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchesShortcut } from './definitions';
import { setSingleKeyShortcuts, singleKeyShortcutsEnabled } from './preference';

afterEach(() => {
  vi.restoreAllMocks();
  setSingleKeyShortcuts(true);
  window.localStorage.clear();
});

describe('the single-key shortcuts choice', () => {
  it('holds for the page when storage refuses to write it', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    setSingleKeyShortcuts(false);
    expect(singleKeyShortcutsEnabled()).toBe(false);
  });

  it('is read by keys matched where they happen, too', () => {
    const p = new KeyboardEvent('keydown', { key: 'p', code: 'KeyP' });
    const enter = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' });
    expect(matchesShortcut(p, 'issue.set-priority')).toBe(true);
    setSingleKeyShortcuts(false);
    expect(matchesShortcut(p, 'issue.set-priority')).toBe(false);
    expect(matchesShortcut(enter, 'create-from-title')).toBe(true);
  });
});
