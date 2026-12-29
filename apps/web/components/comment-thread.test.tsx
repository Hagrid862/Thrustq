// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commentHash } from '../lib/issue/comment-anchor';
import { addPendingPost, pendingPosts, readCommentDraft, writeCommentDraft } from '../lib/issue/comment-drafts';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { clearToasts } from '../lib/toast';
import { IssueComments } from './issue-comments';
import { fakeEngine } from './issue-picker-testing';

const WORKSPACE = id('1');
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

const comment = (n: string, authorId: string, body: string, extra: Partial<SyncRow<'comment'>> = {}) => ({
  ...rows.comment(id(n), ISSUE),
  author_id: authorId,
  body,
  created_at: at(30),
  ...extra,
});

const reaction = (n: string, userId: string, commentId: string | null, emoji: string): SyncRow<'reaction'> => ({
  id: id(n),
  issue_id: ISSUE,
  comment_id: commentId,
  user_id: userId,
  emoji,
  created_at: at(10),
});

const ROOT = comment('c1', BEN, 'Why is it **slow**?\n\nAsk [@Ana](mention:01939000-0000-7000-8000-0000000000a1).');
const REPLY = comment('c2', ANA, 'An index is missing.', { parent_id: ROOT.id, created_at: at(20) });
const OTHER = comment('c3', ANA, 'Unrelated', { created_at: at(25) });
const RESOLVED = { resolved_at: at(1), resolved_by: ANA };

function makeStore(comments: SyncRow<'comment'>[], reactions: SyncRow<'reaction'>[] = [], project = {}) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      project: issueRows.project.map((row) => ({ ...row, ...project })),
      comment: comments,
      reaction: reactions,
    });
    tx.setStatus('ready');
  });
  return store;
}

function setup(store: Store, engine?: SyncEngine | null) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <IssueComments issue={{ id: ISSUE, project_id: issueRows.issue[0]?.project_id as string }} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

const article = (name: string) => screen.getByRole('article', { name });
const openMenu = async (user: ReturnType<typeof userEvent.setup>, name: string, item: string) => {
  await user.click(within(article(name)).getByRole('button', { name: 'Comment actions' }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
};
const replyBox = () => screen.getByRole('textbox', { name: 'Reply' }) as HTMLTextAreaElement;
const box = { userId: ANA, workspaceId: WORKSPACE, issueId: ISSUE, threadId: ROOT.id };

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  clearToasts();
  window.history.replaceState(null, '', '/');
});

describe('a comment thread', () => {
  it('has its replies under its first comment, wherever they fall in time', () => {
    setup(makeStore([ROOT, OTHER, REPLY]));
    expect(screen.getAllByRole('article').map((entry) => entry.getAttribute('aria-label'))).toEqual([
      'Comment by Ben',
      'Reply by Ana',
      'Comment by Ana',
    ]);
    expect(within(screen.getByRole('list', { name: 'Replies' })).getByText('An index is missing.')).toBeTruthy();
  });

  it('keeps the replies of a deleted first comment, and takes no new ones', () => {
    setup(makeStore([REPLY]));
    expect(screen.getByText('This comment was deleted.')).toBeTruthy();
    expect(article('Reply by Ana')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reply in thread' })).toBeNull();
  });

  it('posts a reply to the first comment, from a reply as well, and keeps its own draft', async () => {
    const { user, mutate } = setup(makeStore([ROOT, REPLY]));
    await user.click(within(article('Reply by Ana')).getByRole('button', { name: 'Reply in thread' }));
    await waitFor(() => expect(document.activeElement).toBe(replyBox()));
    await user.type(replyBox(), 'On it');
    expect(readCommentDraft(box)).toBe('On it');
    expect((screen.getByRole('textbox', { name: 'Add a comment' }) as HTMLTextAreaElement).value).toBe('');
    await user.click(screen.getByRole('button', { name: 'Reply' }));
    expect(mutate).toHaveBeenCalledWith('comment.create', {
      id: expect.any(String),
      issue_id: ISSUE,
      body: 'On it',
      parent_id: ROOT.id,
    });
    expect(readCommentDraft(box)).toBe('');
  });

  it('opens with a reply that was not sent, and Cancel throws it away', async () => {
    writeCommentDraft(box, 'Half a thought');
    const { user, mutate } = setup(makeStore([ROOT]));
    expect(replyBox().value).toBe('Half a thought');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Reply' })).toBeNull();
    expect(readCommentDraft(box)).toBe('');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('gives what the reply box of a thread that is gone had kept to the issue’s box', async () => {
    writeCommentDraft(box, 'Half a thought');
    addPendingPost(box, id('c9'), 'Sent offline');
    setup(makeStore([OTHER]));
    const issueBox = screen.getByRole('textbox', { name: 'Add a comment' }) as HTMLTextAreaElement;
    await waitFor(() => expect(issueBox.value).toBe('Half a thought\n\nSent offline'));
    expect(screen.getByText(/wasn’t posted/)).toBeTruthy();
    expect(readCommentDraft(box)).toBe('');
    expect(pendingPosts(box)).toEqual([]);
  });

  it('forgets the pending post of a reply the person deletes', async () => {
    const store = makeStore([ROOT]);
    store.batch((tx) => tx.addLayers([{ id: id('b1'), apply: (view) => view.put('comment', REPLY) }]));
    addPendingPost(box, REPLY.id, REPLY.body);
    const fake = fakeEngine();
    // It still waits to be sent.
    vi.mocked(fake.engine.watchComment).mockImplementation((_commentId, change) => {
      change('queued');
      return () => {};
    });
    const { user } = setup(store, fake.engine);
    await user.click(within(article('Reply by Ana')).getByRole('button', { name: 'Delete' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete comment' }));
    expect(pendingPosts(box)).toEqual([]);
  });

  it('quotes a comment into the reply box, a mention as a name', async () => {
    const { user } = setup(makeStore([ROOT]));
    await openMenu(user, 'Comment by Ben', 'Quote reply');
    expect(replyBox().value).toBe('> Why is it **slow**?\n>\n> Ask @Ana.\n\n');
    await waitFor(() => expect(document.activeElement).toBe(replyBox()));
  });

  it('copies the address of a comment', async () => {
    const { user } = setup(makeStore([ROOT]));
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    window.history.replaceState(null, '', '/acme/issue/WEB-1');
    await openMenu(user, 'Comment by Ben', 'Copy link');
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(`${window.location.origin}/acme/issue/WEB-1${commentHash(ROOT.id)}`),
    );
  });

  it('marks the comment the address points at, and opens its resolved thread', () => {
    window.history.replaceState(null, '', `/acme/issue/WEB-1${commentHash(REPLY.id)}`);
    setup(makeStore([{ ...ROOT, ...RESOLVED }, REPLY]));
    expect(article('Reply by Ana').getAttribute('data-highlighted')).toBe('true');
    expect(article('Comment by Ben').getAttribute('data-highlighted')).toBeNull();
  });
});

describe('a resolved thread', () => {
  it('is resolved from the menu of its first comment only', async () => {
    const { user, mutate } = setup(makeStore([ROOT, REPLY]));
    await user.click(within(article('Reply by Ana')).getByRole('button', { name: 'Comment actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Resolve thread' })).toBeNull();
    await user.keyboard('{Escape}');
    await openMenu(user, 'Comment by Ben', 'Resolve thread');
    expect(mutate).toHaveBeenCalledWith('comment.set_resolved', { comment_id: ROOT.id, resolved: true });
  });

  it('is folded to one line that shows it again, and reopens', async () => {
    const { user, mutate } = setup(makeStore([{ ...ROOT, ...RESOLVED }, REPLY]));
    expect(screen.getByText('Thread by Ben, resolved by Ana · 1 reply')).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show' }));
    expect(article('Comment by Ben')).toBeTruthy();
    expect(article('Reply by Ana')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByRole('article')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(mutate).toHaveBeenCalledWith('comment.set_resolved', { comment_id: ROOT.id, resolved: false });
  });

  it('is found and opened by the page search of the browser once it was drawn', async () => {
    const { user } = setup(makeStore([{ ...ROOT, ...RESOLVED }, REPLY]));
    await user.click(screen.getByRole('button', { name: 'Show' }));
    await user.click(screen.getByRole('button', { name: 'Hide' }));
    const folded = await waitFor(() => {
      const panel = document.querySelector('[hidden="until-found"]');
      expect(panel).not.toBeNull();
      return panel as Element;
    });
    act(() => {
      folded.dispatchEvent(new Event('beforematch', { bubbles: true }));
    });
    expect(screen.getByRole('button', { name: 'Hide' })).toBeTruthy();
    expect(article('Reply by Ana')).toBeTruthy();
  });

  it('stays open when someone else resolves it under a comment being edited', async () => {
    const store = makeStore([ROOT, REPLY]);
    const { user } = setup(store);
    await user.click(within(article('Reply by Ana')).getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe('TEXTAREA'));
    act(() => {
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows, comment: [{ ...ROOT, ...RESOLVED }, REPLY] }));
    });
    expect(screen.getByText('Thread by Ben, resolved by Ana · 1 reply')).toBeTruthy();
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
    expect(document.activeElement?.closest('[hidden]')).toBeNull();
  });

  it('offers no Reopen while the project is archived', () => {
    setup(makeStore([{ ...ROOT, ...RESOLVED }], [], { archived_at: at(100) }));
    expect(screen.getByRole('button', { name: 'Show' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
  });
});

describe('reactions on a comment', () => {
  const thumbs = () => [reaction('f1', BEN, ROOT.id, '👍'), reaction('f2', ANA, ROOT.id, '👍')];

  it('are counted per emoji, name who reacted, and a press takes the own one off or adds it', async () => {
    const { user, mutate } = setup(makeStore([ROOT], [...thumbs(), reaction('f3', BEN, ROOT.id, '🎉')]));
    const mine = screen.getByRole('button', { name: '👍 2: Ben and Ana' });
    expect(mine.getAttribute('aria-pressed')).toBe('true');
    await user.click(mine);
    expect(mutate).toHaveBeenCalledWith('reaction.remove', { issue_id: ISSUE, comment_id: ROOT.id, emoji: '👍' });
    await user.click(screen.getByRole('button', { name: '🎉 1: Ben' }));
    expect(mutate).toHaveBeenCalledWith('reaction.add', {
      id: expect.any(String),
      issue_id: ISSUE,
      comment_id: ROOT.id,
      emoji: '🎉',
    });
  });

  it('are picked from the common ones, or typed, and only as one emoji', async () => {
    const { user, mutate } = setup(makeStore([ROOT]));
    const add = () => within(article('Comment by Ben')).getByRole('button', { name: 'Add reaction' });
    await user.click(add());
    await user.click(await screen.findByRole('button', { name: 'React with 🚀' }));
    expect(mutate).toHaveBeenLastCalledWith('reaction.add', expect.objectContaining({ emoji: '🚀' }));

    await user.click(add());
    const field = await screen.findByRole('textbox', { name: 'Another emoji' });
    await user.type(field, 'yes{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Type or paste one emoji.');
    await user.clear(field);
    await user.type(field, '🦊{Enter}');
    expect(mutate).toHaveBeenLastCalledWith('reaction.add', expect.objectContaining({ emoji: '🦊' }));
    expect(mutate).toHaveBeenCalledTimes(2);
  });

  it('are shown but not changeable while sync has stopped', () => {
    setup(makeStore([ROOT], thumbs()), null);
    expect(screen.getByRole('button', { name: '👍 2: Ben and Ana' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Add reaction' })).toBeNull();
  });

  it('leave with their comment', () => {
    const store = makeStore([ROOT], thumbs());
    setup(store);
    act(() => {
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows }));
    });
    expect(screen.queryByRole('button', { name: /👍/ })).toBeNull();
  });
});
