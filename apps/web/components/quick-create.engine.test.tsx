// @vitest-environment jsdom
/**
 * Quick create (F7, #117) on the real sync engine, success criterion 6: `C`, a title, `Enter` takes under 3 seconds
 * and the issue appears at once. The whole path runs for real: the `C` key (shortcut registry), the create issue
 * provider and form, the sync engine's optimistic mutation and the project's issue list, which is read, not mocked.
 * Only the network is a fake server. The budget is the person's: it covers every step from the first key to the row
 * on screen, with no wait for the server.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocalDatabase } from '../lib/local-db';
import { ANA, useFreshIndexedDb, WEB, WORKSPACE } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { fakeServer } from '../lib/sync/testing';
import { clearToasts, getToasts } from '../lib/toast';
import { CreateIssueProvider } from './create-issue-provider';
import { ProjectIssueList } from './project-issue-list';

const navigation = vi.hoisted(() => ({ pathname: '/acme/project/WEB' }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn() }),
  useParams: () => ({ workspace: 'acme' }),
}));

/** Success criterion 6 (mvp-scope.md): from `C` to the issue in the list. */
const BUDGET_MS = 3000;

let engines: SyncEngine[] = [];

async function open() {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const server = fakeServer();
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    send: (request, signal) => server.send(request, signal),
    sendPull: async () => {
      throw new Error('No pull in these tests');
    },
    lock: processLock,
    pushDelay: 0,
    environment: {
      isVisible: () => true,
      onWake: () => () => {},
      isOnline: () => true,
      onConnectionChange: () => () => {},
      watchServer: () => () => {},
    },
  });
  await engine.load();
  // The copy the server would have sent: `load` reads the (empty) local database, so the rows go in after it.
  store.batch((tx) => {
    tx.replaceConfirmed(issueRows);
    tx.setStatus('ready');
  });
  engines.push(engine);
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <CreateIssueProvider workspace="acme">
            <ProjectIssueList projectId={WEB} workspace="acme" />
          </CreateIssueProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { store, server, engine, user: userEvent.setup() };
}

const rowLinks = () => screen.queryAllByRole('link').map((link) => link.textContent ?? '');

describe('Quick create on the sync engine (success criterion 6)', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    window.localStorage.clear();
    navigation.pathname = '/acme/project/WEB';
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    engines = [];
    cleanup();
    clearToasts();
  });

  it('takes C, a title and Enter under 3 seconds, and the issue is in the open project’s list at once', async () => {
    const { user, server } = await open();
    const before = rowLinks().length;

    const started = performance.now();
    await user.keyboard('c');
    await user.type(await screen.findByRole('textbox', { name: 'Issue title' }), 'Dark mode{Enter}');
    // The form is gone and the row is in the list, with no answer from the server yet.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create issue' })).toBeNull());
    await waitFor(() => expect(rowLinks().some((text) => text.includes('Dark mode'))).toBe(true));
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(BUDGET_MS);
    expect(rowLinks()).toHaveLength(before + 1);
    // It does go out, and the toast then names the ID the server gave.
    await waitFor(() => expect(server.runs.size).toBe(1));
    await waitFor(() => expect(getToasts()[0]?.text).toMatch(/^WEB-\d+ created$/));
  });

  it('shows the row while the server has not answered', async () => {
    const { user, server } = await open();
    let release = () => {};
    server.gate = new Promise((resolve) => {
      release = resolve;
    });
    await user.keyboard('c');
    await user.type(await screen.findByRole('textbox', { name: 'Issue title' }), 'Offline first{Enter}');
    await waitFor(() => expect(rowLinks().some((text) => text.includes('Offline first'))).toBe(true));
    // The server is held on the gate and has done nothing: what is on screen came from the local copy alone.
    expect(server.runs.size).toBe(0);
    release();
    server.gate = null;
    await waitFor(() => expect(server.runs.size).toBe(1));
  });
});
