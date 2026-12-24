// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addPendingPost } from '../lib/issue/comment-drafts';
import type { QueueEntry } from '../lib/local-db';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueStore } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { RefusedChange } from '../lib/sync/refused';
import { clearToasts, getToasts } from '../lib/toast';
import { GONE_TEXT, RefusedChangeLine } from './refused-change';

const WORKSPACE = id('1');
const COMMENT = id('e9');

const entry = (name: string, args: Record<string, unknown>, seq = 1): QueueEntry => ({
  seq,
  mutation_id: `m${seq}`,
  name,
  args,
  state: 'pending',
  result: null,
  error_count: 0,
  applied_mark: null,
});

const comment: RefusedChange = {
  entry: entry('comment.create', { id: COMMENT, issue_id: ISSUE, body: 'Only Safari' }),
  dependents: [],
  waiting: 0,
};
const posted = () => addPendingPost({ userId: ANA, workspaceId: WORKSPACE, issueId: ISSUE }, COMMENT, 'Only Safari');

async function setup(change: RefusedChange = comment) {
  const status = { refused: change as RefusedChange | undefined };
  const discardRefused = vi.fn(async () => {
    status.refused = undefined;
    return 'discarded' as const;
  });
  const engine = { getStatus: () => status, subscribeStatus: () => () => {}, discardRefused };
  const user = userEvent.setup();
  const tree = (shown: boolean) => (
    <StoreProvider store={issueStore()}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine as unknown as SyncEngine}>
          {shown && <RefusedChangeLine change={change} />}
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  const view = render(tree(true));
  await user.click(screen.getByRole('button', { name: 'Review change' }));
  // The dialog's code is fetched on demand.
  await screen.findByRole('dialog');
  /** The change is gone from the status, and the line with it. */
  const goElsewhere = () => {
    status.refused = undefined;
    act(() => view.rerender(tree(false)));
  };
  return { user, discardRefused, goElsewhere };
}

async function confirmation(user: ReturnType<typeof userEvent.setup>, name = 'Discard change') {
  await user.click(screen.getByRole('button', { name }));
  return screen.getByRole('alertdialog');
}

const toasts = () => getToasts().map((each) => each.text);

describe('RefusedChangeLine', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    cleanup();
    clearToasts();
  });

  it('says that a comment posted here keeps its text in the comment box', async () => {
    posted();
    const { user } = await setup();
    const text = (await confirmation(user)).textContent;
    expect(text).toContain('will never be sent. You can’t undo this.');
    expect(text).toContain('The comment’s text stays in its comment box.');
  });

  it('says that the box gets the comment as first posted when an edit of it goes too', async () => {
    posted();
    const edit = entry('comment.edit', { comment_id: COMMENT, body: 'Only Safari, twice' }, 2);
    const { user } = await setup({ ...comment, dependents: [edit] });
    expect((await confirmation(user, 'Discard 2 changes')).textContent).toContain(
      'The comment as first posted stays in its comment box, without your later edit.',
    );
  });

  it('promises no kept text for a comment this device did not post, or for another change', async () => {
    const { user } = await setup();
    expect((await confirmation(user)).textContent).not.toContain('comment box');
    cleanup();
    const title = await setup({ ...comment, entry: entry('issue.set_title', { issue_id: ISSUE, title: 'New' }) });
    expect((await confirmation(title.user)).textContent).not.toContain('comment box');
  });

  it('says why its dialog closed when the change goes without it', async () => {
    const { goElsewhere } = await setup();
    goElsewhere();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toasts()).toEqual([GONE_TEXT]);
  });

  it('says nothing of that when the person closes it or discards here', async () => {
    const closed = await setup();
    await closed.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    closed.goElsewhere();
    cleanup();
    const here = await setup();
    await confirmation(here.user);
    await here.user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(here.discardRefused).toHaveBeenCalledWith('m1', ['m1']);
    here.goElsewhere();
    expect(toasts()).toEqual([]);
  });
});
