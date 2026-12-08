import { describe, expect, it, vi } from 'vitest';
import { computeSyncStatus, SyncStatusTracker } from './status';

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
