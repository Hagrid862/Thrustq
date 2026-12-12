/** The providers a list page needs in a test (#110): the store, a fake sync engine and the signed-in person. Tests only. */
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { listRows } from '../lib/store/list-fixture';
import type { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { SidebarProvider } from './sidebar-provider';

export const pulled: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };

export function fakeEngine(status: SyncStatus = pulled) {
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve({ status: 'applied', result: {} }) }));
  return { mutate, getStatus: () => status, subscribeStatus: () => () => {} };
}

export function ListProviders({
  store,
  userId,
  engine,
  children,
}: {
  store: Store;
  userId: string;
  engine: ReturnType<typeof fakeEngine>;
  children: ReactNode;
}) {
  return (
    <SidebarProvider initialCollapsed={false} initialWidth={null}>
      <StoreProvider store={store}>
        <SyncEngineProvider value={engine as never}>
          <SyncIdentityProvider value={{ userId, workspaceId: listRows.workspace[0]?.id as string }}>
            {children}
          </SyncIdentityProvider>
        </SyncEngineProvider>
      </StoreProvider>
    </SidebarProvider>
  );
}
