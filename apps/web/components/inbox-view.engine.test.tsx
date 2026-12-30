// @vitest-environment jsdom
/**
 * The Inbox on the real sync engine (#436): reading a notification is in the local copy before the server answers,
 * goes out as `notification.mark_read`, and another device that pulls the change shows it read (the acceptance
 * criterion a fake `mutate` can't show).
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PushRequest, SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inboxRows, N1, N2 } from '../lib/inbox/inbox-fixture';
import { openLocalDatabase } from '../lib/local-db';
import { readSyncMeta } from '../lib/local-db/sync-state';
import { BEN, pull, upsert, useFreshIndexedDb, WORKSPACE } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { listRows } from '../lib/store/list-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { fakeServer } from '../lib/sync/testing';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { InboxView } from './inbox-view';
import { SidebarProvider } from './sidebar-provider';

vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

let engines: SyncEngine[] = [];

async function device(online: boolean) {
  const { db } = await openLocalDatabase(BEN, WORKSPACE);
  const store = new Store();
  const server = fakeServer();
  const sent: PushRequest[] = [];
  const engine = new SyncEngine({
    db,
    store,
    userId: BEN,
    workspaceId: WORKSPACE,
    send: (request, signal) => {
      sent.push(request);
      return server.send(request, signal);
    },
    sendPull: async () => {
      throw new Error('No pull in these tests');
    },
    lock: processLock,
    pushDelay: null,
    environment: {
      isVisible: () => true,
      onWake: () => () => {},
      isOnline: () => online,
      onConnectionChange: () => () => {},
      watchServer: () => () => {},
    },
  });
  // The device has had its first pull: a cursor, so the page shows its rows rather than the skeleton.
  await db.meta.put({ ...(await readSyncMeta(db)), cursor: '1' });
  await engine.load();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...listRows, ...inboxRows });
    tx.setStatus('ready');
  });
  engines.push(engine);
  render(
    <SidebarProvider initialMode="expanded" initialWidth={null}>
      <StoreProvider store={store}>
        <SyncIdentityProvider value={{ userId: BEN, workspaceId: WORKSPACE }}>
          <SyncEngineProvider value={engine}>
            <InboxView workspace="acme" />
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>
    </SidebarProvider>,
  );
  return { store, engine, server, sent, user: userEvent.setup() };
}

const unreadDots = () => document.querySelectorAll('[data-unread-dot]').length;

describe('the Inbox on the sync engine', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    window.localStorage.clear();
    clearSelectionMemory();
    setViewportWidth(1440);
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    engines = [];
    cleanup();
    clearToasts();
  });

  it('marks a notification read at once, queues notification.mark_read and sends it when the push runs', async () => {
    const { store, engine, sent, user } = await device(true);
    expect(unreadDots()).toBe(2);
    document.addEventListener('click', (event) => event.preventDefault(), { once: true });
    // The list is N3 (read), N2, N1: the second row is the assignment.
    await user.keyboard('jj{Enter}');
    expect(store.row('notification', N2)?.read_at).not.toBeNull();
    expect(unreadDots()).toBe(1);
    expect(sent).toHaveLength(0);

    await engine.push();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.mutations.map(({ name, args }) => ({ name, args }))).toEqual([
      { name: 'notification.mark_read', args: { notification_id: N2 } },
    ]);
  });

  it('works offline: the change is in the copy and waits in the queue', async () => {
    const { store, engine, server, user } = await device(false);
    expect(engine.getStatus().state).toBe('offline');
    await user.keyboard('jju');
    expect(store.row('notification', N2)?.read_at).not.toBeNull();
    expect(unreadDots()).toBe(1);
    expect(server.requests).toHaveLength(0);
  });

  it('marks all as read in one mutation', async () => {
    const { store, engine, sent, user } = await device(true);
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(unreadDots()).toBe(0);
    expect([N1, N2].map((id) => store.row('notification', id)?.read_at)).not.toContain(null);
    await engine.push();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.mutations.map((mutation) => mutation.name)).toEqual(['notification.mark_all_read']);
  });

  it('shows on another device, after it pulls the row, a notification read here', async () => {
    const other = await device(true);
    expect(unreadDots()).toBe(2);
    const readAt = '2026-12-15T09:00:00.000Z';
    const read = { ...inboxRows.notification[0], read_at: readAt } as SyncRow<'notification'>;
    other.store.batch((tx) => tx.applyPull(pull('2', [upsert('notification', read)])));
    await waitFor(() => expect(unreadDots()).toBe(1));
    expect(document.querySelector(`[data-notification-id="${N1}"] [data-unread-dot]`)).toBeNull();
  });
});
