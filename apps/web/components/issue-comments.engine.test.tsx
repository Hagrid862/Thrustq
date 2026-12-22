// @vitest-environment jsdom
/**
 * The comments of the issue view on the real sync engine (#120): a comment is on the page before the server has
 * answered, works with no connection and goes out when it comes back, and a refused one returns to the box.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dexie } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocalDatabase } from '../lib/local-db';
import { ANA, useFreshIndexedDb, WORKSPACE } from '../lib/local-db/testing';
import { safeReportError } from '../lib/report-error';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { fakeServer, hurriedClock } from '../lib/sync/testing';
import { clearToasts } from '../lib/toast';
import { IssueView } from './issue-view';

vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));
vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));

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
    pushDelay: 0,
    environment: {
      isVisible: () => true,
      onWake: () => () => {},
      isOnline: () => true,
      onConnectionChange: () => () => {},
    },
  });
  await engine.load();
  store.batch((tx) => {
    tx.replaceConfirmed(issueRows);
    tx.setStatus('ready');
  });
  engines.push(engine);
  const user = userEvent.setup();
  /** The issue page of this tab: opened now, and again after `cleanup()` took it off screen. */
  const show = () =>
    render(
      <StoreProvider store={store}>
        <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
          <SyncEngineProvider value={engine}>
            <IssueView workspace="acme" issueRef="WEB-42" />
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
  show();
  return { store, user, server, engine, db, show };
}

const composer = () => screen.getByRole('textbox', { name: 'Add a comment' }) as HTMLTextAreaElement;
const post = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.type(composer(), text);
  await user.click(screen.getByRole('button', { name: 'Comment' }));
};
/** The box empties once the comment is queued and on the page. */
const posted = (user: ReturnType<typeof userEvent.setup>, text: string) =>
  post(user, text).then(() => waitFor(() => expect(composer().value).toBe('')));
const mine = () => screen.getByRole('article', { name: 'Comment by Ana' });

describe('Comments on the sync engine', () => {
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

  it('shows a comment at once, before the server has answered, and empties the box', async () => {
    const { user, server } = await open();
    let release = () => {};
    server.gate = new Promise((resolve) => {
      release = resolve;
    });
    await posted(user, 'On the page already');
    await waitFor(() => expect(composer().value).toBe(''));
    expect(within(mine()).getByText('On the page already')).toBeTruthy();
    await expect.poll(() => server.requests.length).toBe(1);
    expect(server.runs.size).toBe(0);
    release();
    server.gate = null;
    await expect.poll(() => server.runs.size).toBe(1);
    expect(within(mine()).getByText('On the page already')).toBeTruthy();
  });

  it('works with no connection: the comment shows, waits in the queue and is sent when the connection is back', async () => {
    const { user, server, engine } = await open();
    server.failWith = new Error('Offline');
    await posted(user, 'Written offline');
    expect(within(mine()).getByText('Written offline')).toBeTruthy();
    await expect.poll(() => server.requests.length).toBe(0);
    await posted(user, 'A second one');
    expect(screen.getAllByRole('article')).toHaveLength(2);

    server.failWith = null;
    await engine.push();
    await waitFor(() => expect(server.runs.size).toBe(2));
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('edits and deletes a comment of its own while offline', async () => {
    const { user, server } = await open();
    server.failWith = new Error('Offline');
    await posted(user, 'First draft');

    await user.click(within(mine()).getByRole('button', { name: 'Edit' }));
    const field = screen.getByRole('textbox', { name: 'Edit comment' });
    await user.type(field, ' and more');
    await user.click(screen.getByRole('button', { name: 'Save comment' }));
    expect(within(mine()).getByText('First draft and more')).toBeTruthy();
    expect(within(mine()).getByText('edited')).toBeTruthy();

    await user.click(within(mine()).getByRole('button', { name: 'Delete' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete comment' }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
  });

  it('brings a refused comment back after a reload while it waited in the offline queue', async () => {
    const first = await open();
    first.server.failWith = new Error('Offline');
    await posted(first.user, 'Written, then the page was reloaded');
    first.engine.close();
    cleanup();

    const { server, engine } = await open();
    // The queue still holds it: it shows, and the box is empty.
    expect(within(mine()).getByText('Written, then the page was reloaded')).toBeTruthy();
    expect(composer().value).toBe('');
    let release = () => {};
    server.gate = new Promise((resolve) => {
      release = resolve;
    });
    void engine.push();
    await expect.poll(() => server.requests.length).toBe(1);
    server.rejectWith.set(server.requests[0]?.[0] as string, 'not_found');
    release();
    server.gate = null;
    await waitFor(() => expect(composer().value).toBe('Written, then the page was reloaded'));
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByText(/wasn’t posted/)).toBeTruthy();
  });

  const storedDraft = () => window.localStorage.getItem(`thrustq:comment-draft:${ANA}:${WORKSPACE}:${ISSUE}`);

  it('empties the box before the queue has the comment, so a reload cannot post it twice (#566)', async () => {
    const first = await open();
    first.server.failWith = new Error('Offline');
    // The write waits behind a pull and the page is reloaded before it gets through.
    vi.spyOn(first.db.queue, 'add').mockImplementation((() => new Promise<never>(() => {})) as never);
    await post(first.user, 'Only once');
    expect(within(mine()).getByText('Only once')).toBeTruthy();
    expect(composer().value).toBe('');
    expect(storedDraft()).toBeNull();
    first.engine.close();
    cleanup();

    const { server, engine } = await open();
    expect(within(mine()).getByText('Only once')).toBeTruthy();
    expect(composer().value).toBe('');
    await engine.push();
    expect(server.runs.size).toBe(1);
  });

  it('gives the text back, ahead of what was typed since, when the comment could not be queued', async () => {
    const { user, db } = await open();
    let fail = () => {};
    vi.spyOn(db.queue, 'add').mockImplementationOnce(
      (() =>
        new Promise((_, reject) => {
          fail = () => reject(new Error('Quota exceeded'));
        })) as never,
    );
    await post(user, 'Not saved');
    await user.type(composer(), 'Typed since');
    fail();

    await waitFor(() => expect(composer().value).toBe('Not saved\n\nTyped since'));
    expect(storedDraft()).toBe('Not saved\n\nTyped since');
    expect(screen.queryByRole('article')).toBeNull();
    expect(safeReportError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Quota exceeded' }));
    // Not a post the next page would judge as refused: the draft has the text already.
    expect(Object.keys(window.localStorage).filter((key) => key.startsWith('thrustq:comment-pending:'))).toEqual([]);
  });

  it('keeps another tab’s queued comment out of the box, so it is not sent twice (#579)', async () => {
    // This tab is already open, on another page: its store has not read what the other tab queues.
    const second = await open();
    cleanup();
    const first = await open();
    first.server.failWith = new Error('Offline');
    await posted(first.user, 'From the other tab');
    await expect.poll(() => first.db.queue.count()).toBe(1);
    cleanup();

    const held = vi.spyOn(second.engine, 'holdsComment');
    second.show();
    await waitFor(() => expect(held).toHaveBeenCalled());
    await held.mock.results[0]?.value;
    expect(composer().value).toBe('');
    expect(screen.queryByText(/wasn’t posted/)).toBeNull();
    expect(Object.keys(window.localStorage).filter((key) => key.startsWith('thrustq:comment-pending:'))).toHaveLength(
      1,
    );
  });

  it('posts one comment on two clicks and keeps what is typed while the write waits (#579)', async () => {
    const { user, db, server } = await open();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const add = db.queue.add.bind(db.queue);
    // The write waits behind a pull.
    vi.spyOn(db.queue, 'add').mockImplementation(((entry: Parameters<typeof add>[0]) =>
      Dexie.waitFor(gate).then(() => add(entry))) as never);
    await user.type(composer(), 'Once');
    const button = screen.getByRole('button', { name: 'Comment' });
    await user.click(button);
    await user.click(button);
    await user.type(composer(), 'Next one');
    release();
    await expect.poll(() => server.runs.size).toBe(1);
    expect(composer().value).toBe('Next one');
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('puts a comment the server refused back into the box, with a notice, and takes it off the page', async () => {
    const { user, server } = await open();
    let release = () => {};
    server.gate = new Promise((resolve) => {
      release = resolve;
    });
    await post(user, 'You lost access');
    expect(within(mine()).getByText('You lost access')).toBeTruthy();
    await expect.poll(() => server.requests.length).toBe(1);
    const mutationId = server.requests[0]?.[0] as string;
    server.rejectWith.set(mutationId, 'not_found');
    release();
    server.gate = null;
    await waitFor(() => expect(composer().value).toBe('You lost access'));
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByText(/wasn’t posted/)).toBeTruthy();
    // And it is still a draft after a reload.
    cleanup();
    expect(window.localStorage.getItem(`thrustq:comment-draft:${ANA}:${WORKSPACE}:${ISSUE}`)).toBe('You lost access');
  });
});
