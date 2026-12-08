import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearUpgradeReload, reloadForUpgrade, UPGRADE_RELOAD_KEY } from './upgrade';

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
}

describe('reloadForUpgrade', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reloads once, and not again after the reload: it never loops', () => {
    vi.stubGlobal('reportError', vi.fn());
    const storage = memoryStorage();
    const reload = vi.fn();
    expect(reloadForUpgrade(2, { storage, reload })).toBe(true);
    expect(storage.items.get(UPGRADE_RELOAD_KEY)).toBe('2');
    // The reloaded page meets upgrade_required again (the new code isn't out yet): no second reload.
    expect(reloadForUpgrade(2, { storage, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(globalThis.reportError).toHaveBeenCalledTimes(1);
  });

  it('reloads again for a later upgrade once an answer cleared the marker', () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    reloadForUpgrade(2, { storage, reload });
    clearUpgradeReload({ storage });
    expect(reloadForUpgrade(3, { storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('never reloads without storage, where it could not tell a second time from the first', () => {
    vi.stubGlobal('reportError', vi.fn());
    const reload = vi.fn();
    expect(reloadForUpgrade(2, { storage: null, reload })).toBe(false);
    const throwing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {},
    };
    expect(reloadForUpgrade(2, { storage: throwing, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
