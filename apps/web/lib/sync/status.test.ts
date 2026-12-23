import { describe, expect, it, vi } from 'vitest';
import { computeSyncStatus, needsReload, SyncStatusTracker } from './status';

const base = { online: true, pending: 0, failing: false, catchingUp: false, stopped: null, hasCopy: true };

describe('sync status', () => {
  it('is offline without a connection, whatever else holds', () => {
    expect(computeSyncStatus({ ...base, online: false, pending: 3, failing: true }).state).toBe('offline');
  });

  it('is error after a failure or once stopped, syncing with pending changes or while catching up, else idle', () => {
    expect(computeSyncStatus({ ...base, failing: true, pending: 2 }).state).toBe('error');
    expect(computeSyncStatus({ ...base, stopped: 'unauthorized' }).state).toBe('error');
    expect(computeSyncStatus({ ...base, pending: 2 }).state).toBe('syncing');
    expect(computeSyncStatus({ ...base, catchingUp: true }).state).toBe('syncing');
    expect(computeSyncStatus(base).state).toBe('idle');
  });

  it('says it waits only on a new device that is catching up, and tells its listeners when that changes', () => {
    const device = { ...base, catchingUp: true, hasCopy: false, waiting: true };
    expect(computeSyncStatus(device).waiting).toBe(true);
    for (const other of [{ hasCopy: true }, { failing: true }, { online: false }, { waiting: false }]) {
      expect(computeSyncStatus({ ...device, ...other }).waiting).toBeUndefined();
    }
    const tracker = new SyncStatusTracker(device);
    const listener = vi.fn();
    tracker.subscribe(listener);
    tracker.update({ waiting: false });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps the same object and stays quiet until something the UI reads changes', () => {
    const tracker = new SyncStatusTracker(base);
    const listener = vi.fn();
    tracker.subscribe(listener);
    const first = tracker.get();
    tracker.update({ catchingUp: false });
    expect(tracker.get()).toBe(first);
    expect(listener).not.toHaveBeenCalled();
    tracker.update({ pending: 1 });
    expect(tracker.get()).toEqual({ state: 'syncing', pending: 1, stopped: null, hasCopy: true });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('needsReload', () => {
  it('is what only a reload starts again, not what the app takes the person on from', () => {
    const reasons = ['client_error', 'upgrade_required', 'unauthorized', 'removed', 'conflict', 'closed'] as const;
    expect(reasons.filter(needsReload)).toEqual(['client_error', 'upgrade_required']);
    expect(needsReload(null)).toBe(false);
  });
});
