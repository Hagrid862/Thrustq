/**
 * Tests of bulk edit (#453): a list or board on the real sync engine and the fake server, with the command menu, so a
 * test can mark issues with the keyboard, change them and read what the server was sent. Imported only by tests.
 */
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { openLocalDatabase } from '../lib/local-db';
import { ANA, id, rows, WEB, WORKSPACE } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { showRollbackNotices } from '../lib/sync/rollbacks';
import { fakeServer } from '../lib/sync/testing';
import { CommandMenuProvider } from './command-menu-provider';

export const issueId = (n: number) => id(`2${n.toString(16).padStart(5, '0')}`);

export function issue(n: number, overrides: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> {
  return {
    ...rows.issue(issueId(n), WEB, n),
    title: `Task ${n}`,
    status: 'todo',
    priority: 'none',
    assignee_id: null,
    // Newest first inside a group, so the list reads Task 1, Task 2, ... top down.
    created_at: new Date(Date.UTC(2026, 11, 1) - n * 3_600_000).toISOString(),
    ...overrides,
  };
}

export const engines: SyncEngine[] = [];

export function closeEngines() {
  for (const engine of engines.splice(0)) engine.close();
}

/** The screen under test, on an engine that pushes at once to a fake server. Task 1 has the label Bug. */
export async function openBulk(
  issues: SyncRow<'issue'>[],
  screen: ReactNode,
  { connected = true, labels = true, online = true }: { connected?: boolean; labels?: boolean; online?: boolean } = {},
) {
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
    onRollback: showRollbackNotices,
    lock: processLock,
    pushDelay: 0,
    environment: {
      isVisible: () => true,
      onWake: () => () => {},
      isOnline: () => online,
      onConnectionChange: () => () => {},
      watchServer: () => () => {},
    },
  });
  await engine.load();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: issues,
      issue_label: labels ? [{ ...rows.issueLabel(id('f1'), issueId(1)), label_id: BUG }] : [],
    });
    tx.setStatus('ready');
  });
  engines.push(engine);
  const user = userEvent.setup();
  const tree = (
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={connected ? engine : null}>
          <CommandMenuProvider>{screen}</CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  const view = render(tree);
  return { store, user, server, engine, view, tree };
}

/** The server refuses the mutations of these issues with `code`; it answers the rest. */
export function refuseIssues(
  server: ReturnType<typeof fakeServer>,
  issueIds: readonly string[],
  code: 'forbidden' | 'archived' | 'not_found' = 'forbidden',
) {
  const send = server.send;
  server.send = async (request, signal) => {
    for (const { mutation_id, args } of request.mutations) {
      if (typeof args.issue_id === 'string' && issueIds.includes(args.issue_id))
        server.rejectWith.set(mutation_id, code);
    }
    return send(request, signal);
  };
}
