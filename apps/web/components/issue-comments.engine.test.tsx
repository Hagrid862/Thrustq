// @vitest-environment jsdom
/**
 * The comments of the issue view on the real sync engine (#120): a comment is on the page before the server has
 * answered, works with no connection and goes out when it comes back, and a refused one returns to the box.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dexie } from 'dexie';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocalDatabase } from '../lib/local-db';
import { ANA, pull, useFreshIndexedDb, WORKSPACE } from '../lib/local-db/testing';
import { safeReportError } from '../lib/report-error';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { fakePulls, fakeServer, hurriedClock } from '../lib/sync/testing';
import { clearToasts } from '../lib/toast';
import { CommentComposer } from './comment-composer';
import { IssueView } from './issue-view';

vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));
vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));

let engines: SyncEngine[] = [];

async function open() {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const server = fakeServer();
  const pulls = fakePulls();
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    send: (request, signal) => server.send(request, signal),
    // Fails like a dropped connection unless a test queued an answer.
    sendPull: pulls.send,
    lock: processLock,
    now: hurriedClock(),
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
  /** The issue page of this tab: opened now, and again after `cleanup()` took it off screen. */
  const inTab = (page: ReactNode) =>
    render(
      <StoreProvider store={store}>
        <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
          <SyncEngineProvider value={engine}>{page}</SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
  const show = () => inTab(<IssueView workspace="acme" issueRef="WEB-42" />);
  /** Only the comment box, for a second one in the same document: two issue views would bind the same shortcuts. */
  const showComposer = () => inTab(<CommentComposer issueId={ISSUE} />);
  const view = show();
  return { store, user, server, pulls, engine, db, view, show, showComposer };
}

const composer = () => screen.getByRole('textbox', { name: 'Add a comment' }) as HTMLTextAreaElement;
const post = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.type(composer(), text);
  await user.click(screen.getByRole('button', { name: 'Comment' }));
};
/** The box empties once the comment is queued and on the page. */
const posted = (user: ReturnType<typeof userEvent.setup>, text: string) =>
  post(user, text).then(() => waitFor(() => expect(composer().value).toBe('')));
/** The box and the button of one rendered tab, for when two are in the document. */
type View = ReturnType<typeof render>;
const boxIn = (view: View) =>
  within(view.container).getByRole('textbox', { name: 'Add a comment' }) as HTMLTextAreaElement;
const sendIn = (view: View) => within(view.container).getByRole('button', { name: 'Comment' });

/**
 * What a browser does between tabs: each write to `localStorage` is told to the others, a moment later. jsdom has one
 * window, so every box hears it, the writer's too, which changes nothing there.
 */
function linkTabs() {
  const tell = (key: string, newValue: string | null) =>
    setTimeout(() => act(() => void window.dispatchEvent(new StorageEvent('storage', { key, newValue }))));
  const { setItem, removeItem } = Storage.prototype;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    setItem.call(this, key, value);
    tell(key, value);
  });
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key) {
    removeItem.call(this, key);
    tell(key, null);
  });
}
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
    vi.restoreAllMocks();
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

  /** A second tab whose composer is open while the first tab's comment waits in the queue they share. */
  async function otherTabWaits() {
    // Already open, on another page: its store has not read what the first tab queues.
    const second = await open();
    cleanup();
    const first = await open();
    first.server.failWith = new Error('Offline');
    await posted(first.user, 'From the other tab');
    await expect.poll(() => first.db.queue.count()).toBe(1);
    cleanup();

    const holds: string[] = [];
    const watch = second.engine.watchComment.bind(second.engine);
    vi.spyOn(second.engine, 'watchComment').mockImplementation((commentId, change) =>
      watch(commentId, (hold) => {
        holds.push(hold);
        change(hold);
      }),
    );
    second.show();
    await waitFor(() => expect(holds).toContain('queued'));
    return { first, second };
  }

  it('keeps another tab’s queued comment out of the box, so it is not sent twice (#579)', async () => {
    await otherTabWaits();
    expect(composer().value).toBe('');
    expect(screen.queryByText(/wasn’t posted/)).toBeNull();
    expect(Object.keys(window.localStorage).filter((key) => key.startsWith('thrustq:comment-pending:'))).toHaveLength(
      1,
    );
  });

  it('gives back a comment refused while the composer stays open, with no reload', async () => {
    const { first, second } = await otherTabWaits();
    // The tab that posted is gone: this one sends the shared queue.
    first.engine.close();
    const [queued] = await first.db.queue.toArray();
    second.server.rejectWith.set(queued?.mutation_id as string, 'not_found');
    await second.engine.push();
    await waitFor(() => expect(composer().value).toBe('From the other tab'));
    expect(screen.getByText(/wasn’t posted/)).toBeTruthy();
  });

  it('gives back this page’s comment when another tab got the refusal', async () => {
    const other = await open();
    cleanup();
    const page = await open();
    page.server.failWith = new Error('Offline');
    await posted(page.user, 'Refused over there');
    await expect.poll(() => page.db.queue.count()).toBe(1);
    const [queued] = await page.db.queue.toArray();
    other.server.rejectWith.set(queued?.mutation_id as string, 'not_found');
    await other.engine.push();
    // This tab's next pull finds the entry gone: it never learns how it ended.
    page.pulls.answer(pull('1', []));
    await page.engine.pull();
    await waitFor(() => expect(composer().value).toBe('Refused over there'));
    expect(screen.getByText(/wasn’t posted/)).toBeTruthy();
  });

  it('gives the refused text to the box that is open, not to the one the person left', async () => {
    const { user, server, engine, db, show } = await open();
    server.failWith = new Error('Offline');
    await posted(user, 'Left and came back');
    await expect.poll(() => db.queue.count()).toBe(1);
    // Another issue, and back: the box that posted is gone, a new one is on screen.
    cleanup();
    show();

    const [queued] = await db.queue.toArray();
    server.failWith = null;
    server.rejectWith.set(queued?.mutation_id as string, 'not_found');
    await engine.push();
    await waitFor(() => expect(composer().value).toBe('Left and came back'));
    expect(screen.getByText(/wasn’t posted/)).toBeTruthy();
  });

  it.each([
    { shown: false, box: 'had not read it' },
    // As after another tab queued it (`refreshQueue`): the box's thread has it until the refusal.
    { shown: true, box: 'already showed it from the shared queue' },
  ])('gives a refused comment to another tab’s open box when its tab is gone, one that $box', async ({ shown }) => {
    linkTabs();
    const second = await open();
    cleanup();
    // Open before the post, so nothing was waiting when it opened.
    const theirs = second.showComposer();
    const first = await open();
    first.server.failWith = new Error('Offline');
    await first.user.type(boxIn(first.view), 'Posted, then closed');
    await first.user.click(sendIn(first.view));
    await expect.poll(() => first.db.queue.count()).toBe(1);
    first.view.unmount();
    first.engine.close();
    if (shown) await act(() => second.engine.refreshQueue());

    const [queued] = await first.db.queue.toArray();
    expect(second.store.visible.comment.has(queued?.args.id as string)).toBe(shown);
    second.server.rejectWith.set(queued?.mutation_id as string, 'not_found');
    await second.engine.push();
    await waitFor(() => expect(boxIn(theirs).value).toBe('Posted, then closed'));
    expect(within(theirs.container).getByText(/wasn’t posted/)).toBeTruthy();
  });

  it('shows one draft in every open box: a refused text is there once, and a sent one is gone', async () => {
    linkTabs();
    const second = await open();
    cleanup();
    const first = await open();
    const theirs = second.showComposer();
    const both = (text: string) =>
      waitFor(() => expect([boxIn(first.view).value, boxIn(theirs).value]).toEqual([text, text]));
    /** Posts from the first tab while offline, then lets the server refuse it. */
    const refused = async () => {
      first.server.failWith = new Error('Offline');
      await first.user.click(sendIn(first.view));
      await both('');
      await expect.poll(() => first.db.queue.count()).toBe(1);
      const [queued] = await first.db.queue.toArray();
      first.server.rejectWith.set(queued?.mutation_id as string, 'not_found');
      first.server.failWith = null;
      await first.engine.push();
    };

    await first.user.type(boxIn(first.view), 'Try this');
    await both('Try this');
    await refused();
    await both('Try this');
    expect(within(theirs.container).getByText(/wasn’t posted/)).toBeTruthy();
    // Typing in the other tab's box goes on from the refused text (#601): it does not save over it.
    await first.user.type(boxIn(theirs), ' more');
    await both('Try this more');
    await first.user.type(boxIn(theirs), '{Backspace>5/}');
    await both('Try this');
    await refused();
    await both('Try this');

    // Accepted this time: no box keeps a copy that could be posted a second time.
    await first.user.click(sendIn(first.view));
    await both('');
    await expect.poll(async () => (await first.db.queue.toArray()).map((entry) => entry.state)).toEqual(['applied']);
    await both('');
    expect(window.localStorage.getItem(`thrustq:comment-draft:${ANA}:${WORKSPACE}:${ISSUE}`)).toBeNull();
  });

  it('leaves a comment that could not be queued to the box that is open', async () => {
    const { user, db, show } = await open();
    let fail = () => {};
    vi.spyOn(db.queue, 'add').mockImplementationOnce(
      () =>
        new Dexie.Promise((_, reject) => {
          fail = () => reject(new Error('Quota exceeded'));
        }),
    );
    await posted(user, 'Not saved yet');
    cleanup();
    show();
    fail();
    await waitFor(() => expect(composer().value).toBe('Not saved yet'));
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
