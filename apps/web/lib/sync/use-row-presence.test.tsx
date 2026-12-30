// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { id, rows, WEB } from '../local-db/testing';
import { StoreProvider } from '../store/hooks';
import { Store } from '../store/store';
import type { SyncEngine } from './engine';
import { SyncEngineProvider } from './provider';
import { type SyncStatus, SyncStatusTracker } from './status';
import { useRowPresence } from './use-row-presence';

const ISSUE = id('d1');

function storeWith(issues: boolean, status: 'loading' | 'ready' = 'ready'): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ project: [rows.project(WEB, 'WEB')], issue: issues ? [rows.issue(ISSUE, WEB, 1)] : [] });
    tx.setStatus(status);
  });
  return store;
}

/** Just the status side of an engine. */
function engineWith(status: Partial<SyncStatus>): SyncEngine {
  const tracker = new SyncStatusTracker({ hasCopy: status.hasCopy ?? false });
  return {
    getStatus: () => tracker.get(),
    subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
  } as unknown as SyncEngine;
}

function wrapper(store: Store, engine: SyncEngine | null) {
  return ({ children }: { children: ReactNode }) => (
    <StoreProvider store={store}>
      <SyncEngineProvider value={engine}>{children}</SyncEngineProvider>
    </StoreProvider>
  );
}

describe('useRowPresence', () => {
  afterEach(cleanup);

  it('finds a row in the store', () => {
    const { result } = renderHook(() => useRowPresence('issue', ISSUE), { wrapper: wrapper(storeWith(true), null) });
    expect(result.current).toBe('found');
  });

  it('turns missing when a pull purges the row being looked at', () => {
    const store = storeWith(true);
    const { result } = renderHook(() => useRowPresence('issue', ISSUE), {
      wrapper: wrapper(store, engineWith({ hasCopy: true })),
    });
    expect(result.current).toBe('found');
    act(() => store.batch((tx) => tx.replaceConfirmed({ project: [rows.project(WEB, 'WEB')] })));
    expect(result.current).toBe('missing');
  });

  it('waits, and does not say missing, while a reset has emptied the copy', () => {
    const store = storeWith(true);
    const { result } = renderHook(() => useRowPresence('issue', ISSUE), {
      wrapper: wrapper(store, engineWith({ hasCopy: false })),
    });
    expect(result.current).toBe('found');
    act(() => store.batch((tx) => tx.replaceConfirmed({})));
    expect(result.current).toBe('loading');
  });

  it('waits while the copy is read or has not had its first pull', () => {
    const loading = renderHook(() => useRowPresence('issue', ISSUE), {
      wrapper: wrapper(storeWith(false, 'loading'), engineWith({ hasCopy: true })),
    });
    expect(loading.result.current).toBe('loading');
    const fresh = renderHook(() => useRowPresence('issue', ISSUE), {
      wrapper: wrapper(storeWith(false), engineWith({ hasCopy: false })),
    });
    expect(fresh.result.current).toBe('loading');
  });

  it('is missing when the synced copy doesn’t have it', () => {
    const { result } = renderHook(() => useRowPresence('issue', ISSUE), {
      wrapper: wrapper(storeWith(false), engineWith({ hasCopy: true })),
    });
    expect(result.current).toBe('missing');
  });
});
