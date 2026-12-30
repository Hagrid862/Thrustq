// @vitest-environment jsdom
/**
 * The create issue dialog on the real sync engine (#105): the acceptance criteria about the list and offline, which a
 * fake `mutate` can't show: the issue is in the local copy before the server answers, and offline it is `WEB-?`.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UNASSIGNED_ISSUE_NUMBER } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDraft } from '../lib/issue/create-issue';
import { openLocalDatabase } from '../lib/local-db';
import { ANA, useFreshIndexedDb, WEB, WORKSPACE } from '../lib/local-db/testing';
import { Query, selectIssueGroups } from '../lib/store';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { fakeServer } from '../lib/sync/testing';
import { clearToasts, getToasts } from '../lib/toast';
import { CreateIssueDialog } from './create-issue-dialog';

let engines: SyncEngine[] = [];

async function open(online: boolean) {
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
    pushDelay: null,
    environment: {
      isVisible: () => true,
      onWake: () => () => {},
      isOnline: () => online,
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
  const onOpenChange = vi.fn();
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <CreateIssueDialog open onOpenChange={onOpenChange} initial={emptyDraft(WEB)} onOpenIssue={vi.fn()} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { store, engine, server, user, onOpenChange };
}

const issuesIn = (store: Store) =>
  selectIssueGroups(new Query(store), { projectId: WEB }).flatMap((group) => group.issueIds);

describe('CreateIssueDialog on the sync engine', () => {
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

  it('puts the new issue in the project list at once, before the server has answered', async () => {
    const { store, server, user, onOpenChange } = await open(true);
    const before = issuesIn(store).length;
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Dark mode{Enter}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

    // Nothing was pushed yet, and the list already holds it: Backlog, number not known.
    expect(server.requests).toHaveLength(0);
    const ids = issuesIn(store);
    expect(ids).toHaveLength(before + 1);
    const created = ids.map((id) => store.row('issue', id)).find((issue) => issue?.title === 'Dark mode');
    expect(created).toMatchObject({
      project_id: WEB,
      status: 'backlog',
      priority: 'none',
      number: UNASSIGNED_ISSUE_NUMBER,
    });
  });

  it('names the ID with the server number once it answers', async () => {
    const { store, engine, user, onOpenChange } = await open(true);
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Dark mode{Enter}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    await engine.push();
    await waitFor(() => expect(getToasts()[0]?.text).toMatch(/^WEB-\d+ created$/));
    const created = [...new Query(store).rows('issue')].find((issue) => issue.title === 'Dark mode');
    expect(created?.number).toBeGreaterThan(UNASSIGNED_ISSUE_NUMBER);
    expect(getToasts()[0]?.text).toBe(`WEB-${created?.number} created`);
  });

  it('creates offline: in the list at once, queued, and the toast says WEB-?', async () => {
    const { store, engine, server, user, onOpenChange } = await open(false);
    expect(engine.getStatus().state).toBe('offline');
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'On the train{Enter}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    await waitFor(() => expect(getToasts()[0]?.text).toBe('WEB-? created'));
    expect(server.requests).toHaveLength(0);
    const created = [...new Query(store).rows('issue')].find((issue) => issue.title === 'On the train');
    expect(created?.number).toBe(UNASSIGNED_ISSUE_NUMBER);
    expect(issuesIn(store)).toContain(created?.id);
  });
});
