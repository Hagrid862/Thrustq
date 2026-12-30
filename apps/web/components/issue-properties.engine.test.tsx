// @vitest-environment jsdom
/**
 * The issue properties on the real sync engine (#188): every property changes with its key and with the mouse, the new
 * value is on the page before the server has answered and within 100 ms, and the keyboard flows end where they should.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocalDatabase } from '../lib/local-db';
// Not a React hook, whatever its name says.
import { ANA, useFreshIndexedDb as freshIndexedDb, WORKSPACE } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { fakeServer } from '../lib/sync/testing';
import { slowdown, timeCalibration } from '../lib/testing/budget';
import { findPicker } from '../lib/testing/overlay';
import { clearToasts } from '../lib/toast';
import { IssueView } from './issue-view';

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));

let engines: SyncEngine[] = [];

/** How many first picks the 100 ms are measured on: the fastest counts. */
const FIRST_PICKS = 5;

/** No database, no journal and nothing else stored. */
function emptyBrowser() {
  freshIndexedDb();
  window.localStorage.clear();
}

/** Leaves no engine, element or toast of the page behind. */
function closePage() {
  for (const engine of engines) engine.close();
  engines = [];
  cleanup();
  clearToasts();
}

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
  store.batch((tx) => {
    tx.replaceConfirmed(issueRows);
    tx.setStatus('ready');
  });
  engines.push(engine);
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <IssueView workspace="acme" issueRef="WEB-42" />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { store, user, server };
}

const property = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}:`) });
const optionsIn = async (listbox: HTMLElement) =>
  within(listbox)
    .getAllByRole('option')
    .map((option) => option.textContent);

describe('IssueProperties on the sync engine', () => {
  beforeEach(emptyBrowser);
  afterEach(closePage);

  // The first pick of a page is the one that waits longest, so every sample is a first one, on a page and an engine of
  // its own. Several, since a single one also times whatever else the machine was doing just then
  // (`../lib/testing/budget`).
  it('shows a status picked with the mouse while the server has not answered, within 100 ms', async () => {
    const calibration = [timeCalibration()];
    const shownAfter: number[] = [];
    for (let page = 0; page < FIRST_PICKS; page++) {
      if (page > 0) {
        closePage();
        emptyBrowser();
      }
      const { user, server } = await open();
      let release = () => {};
      server.gate = new Promise((resolve) => {
        release = resolve;
      });
      await user.click(property('Status'));
      const done = await screen.findByRole('option', { name: /Done/ });
      const start = performance.now();
      await user.click(done);
      shownAfter.push(performance.now() - start);
      expect(property('Status').getAttribute('aria-label')).toBe('Status: Done');
      calibration.push(timeCalibration());
      // The push is on its way and held: the value on the page is the local copy's, not the server's.
      await expect.poll(() => server.requests.length).toBe(1);
      expect(server.runs.size).toBe(0);
      expect(property('Status').getAttribute('aria-label')).toBe('Status: Done');
      release();
      server.gate = null;
      await expect.poll(() => server.runs.size).toBe(1);
    }
    expect(Math.min(...shownAfter)).toBeLessThan(100 * slowdown(calibration));
  }, 30_000);

  it('shows each property picked with its key at once, and puts focus back on the property', async () => {
    const { user } = await open();
    const cases: [string, RegExp, string, string, string][] = [
      ['s', /change status/i, 'Done', 'Status', 'Status: Done'],
      ['p', /change priority/i, 'Urgent', 'Priority', 'Priority: Urgent'],
      ['a', /assign to/i, 'Ana', 'Assignee', 'Assignee: Ana'],
    ];
    for (const [key, listbox, option, name, label] of cases) {
      await user.keyboard(key);
      await findPicker(listbox);
      await user.click(await screen.findByRole('option', { name: new RegExp(option) }));
      expect(property(name).getAttribute('aria-label')).toBe(label);
      await waitFor(() => expect(document.activeElement).toBe(property(name)));
    }
  });

  it('picks with the keyboard alone: key, type to filter, Enter', async () => {
    const { user } = await open();
    await user.keyboard('p');
    await findPicker(/change priority/i);
    await user.keyboard('urg{Enter}');
    expect(property('Priority').getAttribute('aria-label')).toBe('Priority: Urgent');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('toggles labels with Enter, stays open, and closes with Esc', async () => {
    const { user } = await open();
    await user.keyboard('l');
    const list = await findPicker(/labels/i);
    expect(await optionsIn(list)).toHaveLength(3);
    await user.keyboard('feat{Enter}');
    expect(property('Labels').getAttribute('aria-label')).toBe('Labels: Bug, Feature');
    expect(screen.getByRole('listbox')).toBeDefined();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(property('Labels')));
  });

  it('assigns to you with I and shows it at once', async () => {
    const { user } = await open();
    await user.keyboard('i');
    expect(property('Assignee').getAttribute('aria-label')).toBe('Assignee: Ana');
  });

  it('opens another picker from a key while focus is on a property button', async () => {
    const { user } = await open();
    property('Status').focus();
    await user.keyboard('p');
    expect(await findPicker(/change priority/i)).toBeDefined();
  });
});
