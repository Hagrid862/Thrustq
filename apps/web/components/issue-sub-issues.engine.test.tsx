// @vitest-environment jsdom
/**
 * The sub-issues block on the real sync engine (#203): a sub-issue is in the list before the server has answered, can be
 * added with no connection and goes out when it is back, and one the server refuses leaves the list again.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocalDatabase } from '../lib/local-db';
import { ANA, id, rows, useFreshIndexedDb, WEB, WORKSPACE } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { showRollbackNotices } from '../lib/sync/rollbacks';
import { fakeServer, hurriedClock } from '../lib/sync/testing';
import { clearToasts, getToasts } from '../lib/toast';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueView } from './issue-view';

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));

const PLAN = id('d5');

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
    now: hurriedClock(),
    onRollback: showRollbackNotices,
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
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: [...issueRows.issue, { ...rows.issue(PLAN, WEB, 43), title: 'Dark mode plan' }],
    });
    tx.setStatus('ready');
  });
  engines.push(engine);
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <CommandMenuProvider>
            <IssueView workspace="acme" issueRef="WEB-42" />
          </CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { store, user, server, engine };
}

const add = async (user: ReturnType<typeof userEvent.setup>, title: string) => {
  if (!screen.queryByRole('textbox', { name: 'Sub-issue title' })) {
    await user.click(screen.getByRole('button', { name: 'Add sub-issue' }));
  }
  await user.type(screen.getByRole('textbox', { name: 'Sub-issue title' }), `${title}{Enter}`);
};
const region = () => screen.getByRole('region', { name: 'Sub-issues' });
const titles = () =>
  within(region())
    .queryAllByRole('link')
    .map((link) => link.textContent ?? '');

describe('Sub-issues on the sync engine', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    window.localStorage.clear();
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    engines = [];
    cleanup();
    clearToasts();
  });

  it('shows a new sub-issue at once, before the server has answered, with WEB-? and the parent as its parent', async () => {
    const { user, server, store } = await open();
    let release = () => {};
    server.gate = new Promise((resolve) => {
      release = resolve;
    });
    await add(user, 'First step');
    await waitFor(() => expect(titles()).toHaveLength(1));
    expect(titles()[0]).toContain('First step');
    expect(titles()[0]).toContain('WEB-?');
    expect(within(region()).getByText('0/1')).toBeTruthy();
    const created = store.rows('issue').find((row) => row.title === 'First step');
    expect(created?.parent_id).toBe(ISSUE);
    expect(created?.project_id).toBe(issueRows.issue[0]?.project_id);
    release();
    server.gate = null;
    await expect.poll(() => server.runs.size).toBe(1);
  });

  it('adds sub-issues with no connection, one after the other, and sends them when the connection is back', async () => {
    const { user, server, engine } = await open();
    server.failWith = new Error('Offline');
    await add(user, 'Offline one');
    await add(user, 'Offline two');
    await waitFor(() => expect(titles()).toHaveLength(2));
    // Oldest first, so the next one lands where the eye is.
    expect(titles()[0]).toContain('Offline one');
    expect(titles()[1]).toContain('Offline two');
    expect(within(region()).getByText('0/2')).toBeTruthy();
    await expect.poll(() => server.requests.length).toBe(0);

    server.failWith = null;
    await engine.push();
    await waitFor(() => expect(server.runs.size).toBe(2));
    expect(titles()).toHaveLength(2);
  });

  it('takes a sub-issue the server refused (invalid_parent) off the list again', async () => {
    const { user, server } = await open();
    let release = () => {};
    server.gate = new Promise((resolve) => {
      release = resolve;
    });
    await add(user, 'Not allowed');
    await waitFor(() => expect(titles()).toHaveLength(1));
    await expect.poll(() => server.requests.length).toBe(1);
    server.rejectWith.set(server.requests[0]?.[0] as string, 'invalid_parent');
    release();
    server.gate = null;
    await waitFor(() => expect(within(region()).queryAllByRole('link')).toHaveLength(0));
  });
  it('takes an existing issue the server refused as a sub-issue (invalid_parent) off the list, with the usual notice', async () => {
    const { user, server, store } = await open();
    let release = () => {};
    server.gate = new Promise((resolve) => {
      release = resolve;
    });
    await user.click(screen.getByRole('button', { name: 'Add existing issue…' }));
    const menu = await screen.findByRole('dialog', { name: 'Command menu' });
    // The search field takes the focus a frame after the menu appears.
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole('combobox')));
    await user.keyboard('plan{Enter}');
    // In the block before the server has answered, with the parent set in the local copy.
    await waitFor(() => expect(titles()).toHaveLength(1));
    expect(titles()[0]).toContain('Dark mode plan');
    expect(within(region()).getByText('0/1')).toBeTruthy();
    expect(store.row('issue', PLAN)?.parent_id).toBe(ISSUE);
    await expect.poll(() => server.requests.length).toBe(1);

    server.rejectWith.set(server.requests[0]?.[0] as string, 'invalid_parent');
    release();
    server.gate = null;
    await waitFor(() => expect(within(region()).queryAllByRole('link')).toHaveLength(0));
    expect(store.row('issue', PLAN)?.parent_id).toBeNull();
    expect(getToasts().map((entry) => entry.text)).toEqual(['Couldn’t save WEB-43: it can’t be a sub-issue there.']);
  });
});
