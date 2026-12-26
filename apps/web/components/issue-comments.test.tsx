// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addPendingPost, pendingPosts } from '../lib/issue/comment-drafts';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN, DEE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { clearToasts, getToasts } from '../lib/toast';
import { openCommentMenu, pickCommentAction } from './issue-comment-testing';
import { IssueComments } from './issue-comments';
import { fakeEngine, OFFLINE } from './issue-picker-testing';

const upload = vi.hoisted(() => vi.fn());
vi.mock('../lib/attachment/upload', () => ({ uploadAttachment: upload }));

const WORKSPACE = id('1');
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

const comment = (n: string, authorId: string, body: string, extra: Partial<SyncRow<'comment'>> = {}) => ({
  ...rows.comment(id(n), ISSUE),
  author_id: authorId,
  body,
  created_at: at(30),
  ...extra,
});

const BEN_COMMENT = comment('c1', BEN, 'Looks **good** to me');
const ANA_COMMENT = comment('c2', ANA, 'I will fix it', { edited_at: at(5) });
const DEE_COMMENT = comment('c3', DEE, 'From a former member');

function makeStore(extra: SyncRow<'comment'>[] = [BEN_COMMENT, ANA_COMMENT, DEE_COMMENT], project = {}) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      project: issueRows.project.map((row) => ({ ...row, ...project })),
      comment: extra,
    });
    tx.setStatus('ready');
  });
  return store;
}

type Setup = { store?: Store; engine?: SyncEngine | null; userId?: string };

function setup({ store = makeStore(), engine, userId = ANA }: Setup = {}) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  const tree = (
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <IssueComments issue={{ id: ISSUE, project_id: issueRows.issue[0]?.project_id as string }} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  const view = render(tree);
  return { user, store, mutate: fake.mutate, rerender: () => view.rerender(tree), unmount: view.unmount };
}

const composer = () => screen.getByRole('textbox', { name: 'Add a comment' }) as HTMLTextAreaElement;
const send = () => screen.getByRole('button', { name: 'Comment' });
const thread = (name: string) => screen.getByRole('article', { name });

describe('IssueComments', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    cleanup();
    clearToasts();
  });

  describe('the thread', () => {
    it('says it is loading until the comments are read, and announces none of them as new', () => {
      const store = new Store();
      store.batch((tx) => {
        tx.replaceConfirmed(issueRows);
        tx.setStatus('ready');
        tx.setPartial(true);
      });
      setup({ store });
      expect(screen.getByText('Loading…')).toBeTruthy();

      act(() => {
        store.stage('comment', [comment('c1', BEN, 'Just now', { created_at: at(0) })]);
        store.batch((tx) => tx.setPartial(false));
      });

      expect(screen.queryByText('Loading…')).toBeNull();
      expect(thread('Comment by Ben')).toBeTruthy();
      expect(document.querySelector('[aria-live="polite"].sr-only')?.textContent).toBe('');
    });

    it('lists the comments oldest first with name, time, "edited" and the Markdown body', () => {
      setup({
        store: makeStore([
          comment('c1', BEN, 'second', { created_at: at(20) }),
          comment('c2', ANA, 'first', { created_at: at(40) }),
        ]),
      });
      const articles = screen.getAllByRole('article');
      expect(articles.map((article) => article.getAttribute('aria-label'))).toEqual([
        'Comment by Ana',
        'Comment by Ben',
      ]);
      expect(within(articles[1] as HTMLElement).getByText(/^(19|20) min ago$/)).toBeTruthy();
    });

    it('renders the body as Markdown and marks an edited comment', () => {
      setup();
      expect(within(thread('Comment by Ben')).getByText('good').tagName).toBe('STRONG');
      expect(within(thread('Comment by Ben')).queryByText('edited')).toBeNull();
      expect(within(thread('Comment by Ana')).getByText('edited')).toBeTruthy();
    });

    it('keeps a former member’s comment, with the name marked', () => {
      setup();
      expect(within(thread('Comment by Dee')).getByText(/\(former member\)/)).toBeTruthy();
    });

    it('shows a mention as the person’s current name, "Unknown person" for an id it does not know, and never links it', () => {
      setup({
        store: makeStore([
          comment('c1', BEN, `Thanks [@An old name](mention:${DEE}) and [@Nobody](mention:${id('f9')}).`),
        ]),
      });
      const body = thread('Comment by Ben');
      expect(body.textContent).toContain('Thanks @Dee and @Unknown person.');
      expect(body.textContent).not.toContain('An old name');
      expect(within(body).queryByRole('link')).toBeNull();
    });

    it('is a region named Activity', () => {
      setup();
      expect(screen.getByRole('region', { name: 'Activity' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 2, name: 'Activity' })).toBeTruthy();
    });
  });

  describe('Activity entries', () => {
    const event = (
      n: string,
      kind: SyncRow<'activity_event'>['kind'],
      minutesAgo: number,
      data: Record<string, unknown> = {},
      extra: Partial<SyncRow<'activity_event'>> = {},
    ): SyncRow<'activity_event'> => ({
      ...rows.event(id(n), ISSUE),
      kind,
      data,
      actor_id: ANA,
      created_at: at(minutesAgo),
      ...extra,
    });

    function storeWith(
      events: SyncRow<'activity_event'>[],
      comments: SyncRow<'comment'>[] = [],
      refs: SyncRow<'activity_event_ref'>[] = [],
    ) {
      const store = new Store();
      store.batch((tx) => {
        tx.replaceConfirmed({ ...issueRows, comment: comments, activity_event: events, activity_event_ref: refs });
        tx.setStatus('ready');
      });
      return store;
    }

    const items = () => within(screen.getByRole('list')).getAllByRole('listitem');

    it('shares the stream with the comments, oldest first: who, what and when', () => {
      setup({
        store: storeWith(
          [
            event('e1', 'issue_created', 125),
            event('e2', 'status_changed', 95, { from: 'todo', to: 'in_progress' }),
            event('e3', 'comment_created', 30, {}, { comment_id: id('c1'), actor_id: BEN }),
          ],
          [comment('c1', BEN, 'Looks good', { created_at: at(30) })],
        ),
      });
      const texts = items().map((item) => item.textContent);
      expect(texts).toHaveLength(3);
      expect(texts[0]).toMatch(/Ana created the issue\s*2 h ago$/);
      expect(texts[1]).toMatch(/Ana changed status from Todo to In Progress\s*1 h ago$/);
      // The comment itself stands for its "comment_created" entry.
      expect(items()[2]?.querySelector('article')?.getAttribute('aria-label')).toBe('Comment by Ben');
    });

    it('keeps the trace of a deleted comment', () => {
      setup({ store: storeWith([event('e1', 'comment_deleted', 5, {}, { comment_id: id('c9'), actor_id: BEN })]) });
      expect(items().map((item) => item.textContent)).toEqual([expect.stringMatching(/Ben deleted a comment/)]);
    });

    it('marks a former member and gives the full date on hover', () => {
      setup({ store: storeWith([event('e1', 'issue_created', 5, {}, { actor_id: DEE })]) });
      expect(items()[0]?.textContent).toContain('Dee (former member) created the issue');
      expect(items()[0]?.querySelector('time')?.getAttribute('title')).toBeTruthy();
    });

    it('does not name a project the person cannot see', () => {
      const moved = event('e1', 'moved', 5);
      const toWeb = {
        ...rows.eventRef(id('r1'), id('e1'), issueRows.project[0]?.id as string),
        side: 'to' as const,
        number: 42,
      };
      setup({ store: storeWith([moved], [], [toWeb]) });
      const text = items()[0]?.textContent ?? '';
      expect(text).toContain('moved the issue from another project to');
      expect(text).not.toMatch(/Security|SEC-/);
    });

    it('is a list of entries and comments with the composer after it', () => {
      setup({ store: storeWith([event('e1', 'issue_created', 5)]) });
      expect(items()).toHaveLength(1);
      expect(screen.getByRole('textbox', { name: 'Add a comment' })).toBeTruthy();
    });
  });

  describe('Edit and Delete', () => {
    it('are on the person’s own comments only, also for an owner', async () => {
      const { user } = setup(); // Ana is the workspace owner
      await openCommentMenu(user, thread('Comment by Ana'));
      expect(await screen.findByRole('menuitem', { name: 'Edit comment' })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: 'Delete comment' })).toBeTruthy();
      await user.keyboard('{Escape}');
      for (const name of ['Comment by Ben', 'Comment by Dee']) {
        await openCommentMenu(user, thread(name));
        expect(await screen.findByRole('menuitem', { name: 'Copy link' })).toBeTruthy();
        expect(screen.queryByRole('menuitem', { name: 'Edit comment' })).toBeNull();
        expect(screen.queryByRole('menuitem', { name: 'Delete comment' })).toBeNull();
        await user.keyboard('{Escape}');
      }
    });

    it('are reachable by keyboard and shown while focus is inside the comment', async () => {
      const { user } = setup();
      const own = thread('Comment by Ana');
      const menu = within(own).getByRole('button', { name: 'Comment actions' });
      // Hidden by opacity until hover or focus-within, but never removed from the tab order.
      const actions = menu.parentElement as HTMLElement;
      expect(actions.className).toContain('opacity-0');
      expect(actions.className).toContain('group-focus-within/comment:opacity-100');
      expect(actions.className).toContain('group-hover/comment:opacity-100');
      // Ben's comment comes first: its three actions, then Ana's.
      for (let step = 0; step < 6; step++) await user.tab();
      expect(document.activeElement).toBe(menu);
    });

    it('are not offered while the project is archived or sync has stopped', async () => {
      for (const options of [{ store: makeStore(undefined, { archived_at: at(100) }) }, { engine: null }]) {
        cleanup();
        const { user } = setup(options);
        await openCommentMenu(user, thread('Comment by Ana'));
        expect(await screen.findByRole('menuitem', { name: 'Copy link' })).toBeTruthy();
        expect(screen.queryByRole('menuitem', { name: 'Edit comment' })).toBeNull();
        expect(screen.queryByRole('menuitem', { name: 'Delete comment' })).toBeNull();
      }
    });
  });

  describe('editing', () => {
    it('opens the field with the text, saves with Save comment and sends comment.edit', async () => {
      const { user, mutate } = setup();
      await pickCommentAction(user, thread('Comment by Ana'), 'Edit comment');
      const field = screen.getByRole('textbox', { name: 'Edit comment' }) as HTMLTextAreaElement;
      expect(field.value).toBe('I will fix it');
      await waitFor(() => expect(document.activeElement).toBe(field));
      await user.type(field, ' soon');
      await user.click(screen.getByRole('button', { name: 'Save comment' }));
      expect(mutate).toHaveBeenCalledWith('comment.edit', { comment_id: ANA_COMMENT.id, body: 'I will fix it soon' });
      expect(screen.queryByRole('textbox', { name: 'Edit comment' })).toBeNull();
      // Focus goes back to the menu that holds "Edit comment".
      await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Comment actions'));
    });

    it('saves with ⌘Enter', async () => {
      const { user, mutate } = setup();
      await pickCommentAction(user, thread('Comment by Ana'), 'Edit comment');
      await user.type(screen.getByRole('textbox', { name: 'Edit comment' }), '!{Control>}{Enter}{/Control}');
      expect(mutate).toHaveBeenCalledWith('comment.edit', { comment_id: ANA_COMMENT.id, body: 'I will fix it!' });
    });

    it('Cancel throws the change away and sends nothing', async () => {
      const { user, mutate } = setup();
      await pickCommentAction(user, thread('Comment by Ana'), 'Edit comment');
      await user.type(screen.getByRole('textbox', { name: 'Edit comment' }), ' more');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(mutate).not.toHaveBeenCalled();
      expect(within(thread('Comment by Ana')).getByText('I will fix it')).toBeTruthy();
    });

    it('sends nothing for an unchanged text, and refuses an empty one', async () => {
      const { user, mutate } = setup();
      await pickCommentAction(user, thread('Comment by Ana'), 'Edit comment');
      await user.click(screen.getByRole('button', { name: 'Save comment' }));
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.queryByRole('textbox', { name: 'Edit comment' })).toBeNull();

      await pickCommentAction(user, thread('Comment by Ana'), 'Edit comment');
      await user.clear(screen.getByRole('textbox', { name: 'Edit comment' }));
      const save = screen.getByRole('button', { name: 'Save comment' });
      expect(save.getAttribute('aria-disabled')).toBe('true');
      await user.click(save);
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: 'Edit comment' })).toBeTruthy();
    });
  });

  describe('deleting', () => {
    it('asks first, names the verb and sends comment.delete only on confirm', async () => {
      const { user, mutate } = setup();
      await pickCommentAction(user, thread('Comment by Ana'), 'Delete comment');
      const dialog = await screen.findByRole('alertdialog', { name: 'Delete this comment?' });
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(mutate).not.toHaveBeenCalled();

      await pickCommentAction(user, thread('Comment by Ana'), 'Delete comment');
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete comment' }));
      expect(mutate).toHaveBeenCalledWith('comment.delete', { comment_id: ANA_COMMENT.id });
    });
  });

  describe('the composer', () => {
    it('has a label, a placeholder and a Comment button that is disabled while empty', async () => {
      const { user, mutate } = setup();
      expect(composer().placeholder).toBe('Add a comment…');
      expect(send().getAttribute('aria-disabled')).toBe('true');
      await user.click(send());
      expect(mutate).not.toHaveBeenCalled();
      await user.type(composer(), '   ');
      expect(send().getAttribute('aria-disabled')).toBe('true');
      await user.type(composer(), 'hi');
      expect(send().getAttribute('aria-disabled')).not.toBe('true');
    });

    it('posts with the button: a uuid7 id, the issue and the text; then empties and keeps focus out of the way', async () => {
      const { user, mutate } = setup();
      await user.type(composer(), 'A **new** comment');
      await user.click(send());
      expect(mutate).toHaveBeenCalledTimes(1);
      const [name, args] = mutate.mock.calls[0] as [string, Record<string, string>];
      expect(name).toBe('comment.create');
      expect(args).toMatchObject({ issue_id: ISSUE, body: 'A **new** comment' });
      expect(args.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      await waitFor(() => expect(composer().value).toBe(''));
    });

    it('posts with ⌘Enter and keeps focus in the box for the next comment', async () => {
      const { user, mutate } = setup();
      await user.type(composer(), 'quick{Control>}{Enter}{/Control}');
      expect(mutate).toHaveBeenCalledWith('comment.create', expect.objectContaining({ body: 'quick' }));
      await waitFor(() => expect(composer().value).toBe(''));
      expect(document.activeElement).toBe(composer());
    });

    it('keeps the text in the box when nothing was queued', async () => {
      const fake = fakeEngine();
      fake.mutate.mockResolvedValueOnce(null as never);
      const { user } = setup({ engine: fake.engine });
      await user.type(composer(), 'keep me');
      await user.click(send());
      expect(composer().value).toBe('keep me');
    });

    it('is closed while sync is stopped and in an archived project', () => {
      setup({ engine: null });
      expect(composer().readOnly).toBe(true);
      expect(send().getAttribute('aria-disabled')).toBe('true');
      cleanup();
      setup({ store: makeStore(undefined, { archived_at: at(10) }) });
      expect(composer().readOnly).toBe(true);
      expect(composer().placeholder).toBe('This project is archived.');
    });

    it('still posts while offline: the change is queued', async () => {
      const fake = fakeEngine(undefined, OFFLINE);
      const { user } = setup({ engine: fake.engine });
      await user.type(composer(), 'offline note');
      await user.click(send());
      expect(fake.mutate).toHaveBeenCalledWith('comment.create', expect.objectContaining({ body: 'offline note' }));
    });
  });

  describe('the draft', () => {
    it('keeps the text across a reload, per issue and person', async () => {
      const first = setup();
      await first.user.type(composer(), 'half a thought');
      first.unmount();
      cleanup();
      setup();
      expect(composer().value).toBe('half a thought');
      cleanup();
      setup({ userId: BEN });
      expect(composer().value).toBe('');
    });

    it('is gone once the comment is posted', async () => {
      const first = setup();
      await first.user.type(composer(), 'done{Control>}{Enter}{/Control}');
      await waitFor(() => expect(composer().value).toBe(''));
      first.unmount();
      cleanup();
      setup();
      expect(composer().value).toBe('');
    });

    it('comes back with a notice when the server refuses the comment', async () => {
      const refused = fakeEngine({ status: 'rejected', code: 'not_found', message: 'Not found' });
      const { user } = setup({ engine: refused.engine });
      await user.type(composer(), 'lost access');
      await user.click(send());
      await waitFor(() => expect(composer().value).toBe('lost access'));
      expect(screen.getByRole('status').textContent).toContain('wasn’t posted');
      // It is a draft again: a reload finds it.
      cleanup();
      setup();
      expect(composer().value).toBe('lost access');
    });

    it('puts a refused text ahead of what was typed meanwhile', async () => {
      let refuse = () => {};
      const fake = fakeEngine();
      fake.mutate.mockImplementationOnce(async () => ({
        mutationId: id('f9'),
        settled: new Promise((resolve) => {
          refuse = () => resolve({ status: 'rejected', code: 'forbidden', message: 'No' });
        }),
      }));
      const { user } = setup({ engine: fake.engine });
      await user.type(composer(), 'first');
      await user.click(send());
      await waitFor(() => expect(composer().value).toBe(''));
      await user.type(composer(), 'second');
      await act(async () => refuse());
      await waitFor(() => expect(composer().value).toBe('first\n\nsecond'));
    });
  });

  describe('a post left over from an earlier page', () => {
    const owner = { userId: ANA, workspaceId: WORKSPACE, issueId: ISSUE };

    it('brings the text back when the comment is gone and was never confirmed (the server refused it)', async () => {
      addPendingPost(owner, id('c7'), 'refused while the page was closed');
      setup();
      await waitFor(() => expect(composer().value).toBe('refused while the page was closed'));
      expect(screen.getByText(/wasn’t posted/)).toBeTruthy();
      expect(pendingPosts(owner)).toEqual([]);
    });

    it('drops the record once the comment is confirmed, leaving the box alone', () => {
      addPendingPost(owner, ANA_COMMENT.id, 'I will fix it');
      setup();
      expect(composer().value).toBe('');
      expect(pendingPosts(owner)).toEqual([]);
    });

    it('keeps the record while the comment still waits in the queue (visible, not confirmed)', () => {
      const store = makeStore([]);
      store.batch((tx) =>
        tx.addLayers([
          {
            id: id('b1'),
            apply: (view) => view.put('comment', { ...ANA_COMMENT, id: id('c6') }),
          },
        ]),
      );
      addPendingPost(owner, id('c6'), 'queued');
      setup({ store });
      expect(composer().value).toBe('');
      expect(pendingPosts(owner)).toEqual([[id('c6'), 'queued']]);
    });

    it('leaves another tab’s record alone while its comment waits, also one posted after this page opened', async () => {
      const fake = fakeEngine();
      vi.mocked(fake.engine.watchComment).mockImplementation((_commentId, change) => {
        change('queued');
        return () => {};
      });
      setup({ engine: fake.engine });
      addPendingPost(owner, id('c5'), 'posted in the other tab');
      await act(async () => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: `thrustq:comment-pending:${ANA}:${WORKSPACE}:${ISSUE}:${id('c5')}`,
            newValue: 'posted in the other tab',
          }),
        );
      });
      expect(fake.engine.watchComment).toHaveBeenCalledWith(id('c5'), expect.any(Function));
      expect(composer().value).toBe('');
      expect(pendingPosts(owner)).toEqual([[id('c5'), 'posted in the other tab']]);
    });

    it('is forgotten when the person deletes that comment', async () => {
      addPendingPost(owner, ANA_COMMENT.id, 'I will fix it');
      const { user } = setup({ store: makeStore([ANA_COMMENT]) });
      await pickCommentAction(user, thread('Comment by Ana'), 'Delete comment');
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete comment' }));
      expect(pendingPosts(owner)).toEqual([]);
    });
  });

  describe('announcements', () => {
    it('says politely when someone else comments, and not for the person’s own', async () => {
      const { store } = setup({ store: makeStore([BEN_COMMENT]) });
      const live = () => document.querySelector('.sr-only[aria-live="polite"]');
      expect(live()?.textContent).toBe('');
      await act(async () => {
        store.batch((tx) =>
          tx.replaceConfirmed({
            ...issueRows,
            comment: [BEN_COMMENT, comment('c9', BEN, 'again', { created_at: at(0) })],
          }),
        );
      });
      expect(live()?.textContent).toBe('Ben commented');
      await act(async () => {
        store.batch((tx) =>
          tx.replaceConfirmed({
            ...issueRows,
            comment: [
              BEN_COMMENT,
              comment('c9', BEN, 'again', { created_at: at(0) }),
              comment('c8', ANA, 'mine', { created_at: at(0) }),
            ],
          }),
        );
      });
      expect(live()?.textContent).toBe('Ben commented');
    });

    it('does not announce old comments that a first pull brings into an open page', async () => {
      const { store } = setup({ store: makeStore([]) });
      await act(async () => {
        store.batch((tx) => tx.replaceConfirmed({ ...issueRows, comment: [BEN_COMMENT] }));
      });
      expect(document.querySelector('.sr-only[aria-live="polite"]')?.textContent).toBe('');
    });
  });
});

describe('IssueComments attachments (#701)', () => {
  afterEach(() => {
    cleanup();
    clearToasts();
    window.localStorage.clear();
  });

  const LINK = '![shot.png](/api/attachments/1)';
  const SHOT = new File(['x'], 'shot.png', { type: 'image/png' });
  const picker = (near: HTMLElement) => {
    let node: HTMLElement | null = near;
    while (node && !node.querySelector('input[type="file"]')) node = node.parentElement;
    return node?.querySelector('input[type="file"]') as HTMLInputElement;
  };

  it('attaches to a new comment, and does not post it while the file is on its way', async () => {
    let done: (outcome: unknown) => void = () => {};
    upload.mockImplementation(() => new Promise((resolve) => (done = resolve)));
    const { user, mutate } = setup();
    await user.type(composer(), 'See this');
    expect(screen.getByRole('button', { name: 'Attach a file' })).toBeDefined();
    await user.upload(picker(composer()), SHOT);
    await waitFor(() => expect(upload).toHaveBeenCalledWith({ issueId: ISSUE }, SHOT));

    await user.click(send());
    expect(mutate).not.toHaveBeenCalled();
    expect(getToasts().map((entry) => entry.text)).toContain('Wait for the file to finish attaching.');

    await act(async () => done({ kind: 'done', markdown: LINK }));
    await user.click(send());
    expect(mutate).toHaveBeenCalledWith(
      'comment.create',
      expect.objectContaining({ body: expect.stringContaining(`See this\n\n${LINK}`) }),
    );
  });

  it('attaches while a comment is edited, and says why a file was not attached', async () => {
    upload.mockResolvedValue({ kind: 'failed', message: 'Couldn’t attach “shot.png”. Try again.' });
    const { user } = setup();
    await pickCommentAction(user, thread('Comment by Ana'), 'Edit comment');
    const field = screen.getByRole('textbox', { name: 'Edit comment' }) as HTMLTextAreaElement;
    await user.upload(picker(field), SHOT);
    await waitFor(() =>
      expect(getToasts().map((entry) => entry.text)).toContain('Couldn’t attach “shot.png”. Try again.'),
    );
    expect(field.value).toBe('I will fix it');
  });
});
