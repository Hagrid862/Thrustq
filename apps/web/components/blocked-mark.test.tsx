// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { IssueStatus, SyncRow } from '@thrustq/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { BLOCKED_TEXT } from './blocked-mark';
import { loadIssueBoard } from './lazy-issue-board';
import { ProjectBoard } from './project-board';
import { ProjectIssueList } from './project-issue-list';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const issueId = (n: number) => id(`1${n.toString(16).padStart(5, '0')}`);
const issue = (n: number, status: IssueStatus): SyncRow<'issue'> => ({
  ...rows.issue(issueId(n), WEB, n),
  title: `Task ${n}`,
  status,
});

/** Task 1 is blocked by Task 2, Task 3 by Task 4 and Task 6 by Task 5 (which is not blocked itself, only related to Task 2). */
function storeWith(blockerStatus: IssueStatus) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: [
        issue(1, 'todo'),
        issue(2, blockerStatus),
        issue(3, 'todo'),
        issue(4, 'in_review'),
        issue(5, 'todo'),
        issue(6, 'todo'),
      ],
      issue_label: [],
      issue_relation: [
        rows.issueRelation(id('a1'), issueId(2), issueId(1), 'blocks'),
        rows.issueRelation(id('a2'), issueId(4), issueId(3), 'blocks'),
        rows.issueRelation(id('a3'), issueId(5), issueId(6), 'blocks'),
        rows.issueRelation(id('a4'), issueId(5), issueId(2), 'related'),
      ],
    });
    tx.setStatus('ready');
  });
  return store;
}

const withIdentity = (store: Store, view: 'list' | 'board', userId = ANA) =>
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <div data-testid="scroller" style={{ overflow: 'auto', height: 400 }}>
          {view === 'list' ? (
            <ProjectIssueList projectId={WEB} workspace="acme" />
          ) : (
            <ProjectBoard projectId={WEB} workspace="acme" />
          )}
        </div>
      </SyncIdentityProvider>
    </StoreProvider>,
  );

const blockedTitles = () =>
  screen
    .queryAllByRole('img', { name: BLOCKED_TEXT })
    .map((icon) => icon.closest('[data-issue-id]')?.querySelector('a')?.textContent);

// The board is loaded on demand; these tests are about the board once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

describe('the blocked icon (P15)', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(cleanup);

  it.each(['list', 'board'] as const)('shows on %s issues with an open blocker, named', (view) => {
    withIdentity(storeWith('in_progress'), view);
    expect(blockedTitles().sort()).toEqual(['Task 1', 'Task 3', 'Task 6']);
  });

  it.each(['list', 'board'] as const)(
    'goes when the blocker is Done or Canceled, and only for that one issue (%s)',
    (view) => {
      withIdentity(storeWith('done'), view);
      expect(blockedTitles().sort()).toEqual(['Task 3', 'Task 6']);
      cleanup();
      withIdentity(storeWith('canceled'), view);
      expect(blockedTitles().sort()).toEqual(['Task 3', 'Task 6']);
    },
  );

  it('says so in the name of a board card, which hides what is inside it', () => {
    withIdentity(storeWith('in_progress'), 'board');
    const card = (n: number) => screen.getByRole('listitem', { name: new RegExp(`^WEB-${n}: `) });
    expect(card(1).getAttribute('aria-label')).toContain(', blocked');
    expect(card(2).getAttribute('aria-label')).not.toContain('blocked');
  });

  it('updates live: closing the blocker removes the icon, reopening it brings it back', () => {
    const store = storeWith('in_progress');
    withIdentity(store, 'list');
    expect(blockedTitles()).toContain('Task 1');
    const blocker = store.row('issue', issueId(2)) as SyncRow<'issue'>;
    act(() => store.batch((tx) => tx.putConfirmed('issue', { ...blocker, status: 'done' })));
    expect(blockedTitles().sort()).toEqual(['Task 3', 'Task 6']);
    act(() => store.batch((tx) => tx.putConfirmed('issue', { ...blocker, status: 'todo' })));
    expect(blockedTitles().sort()).toEqual(['Task 1', 'Task 3', 'Task 6']);
  });

  it('says "blocked" in the name of a list row, which is what the keyboard selection reads', () => {
    withIdentity(storeWith('in_progress'), 'list');
    const row = screen.getByRole('group', { name: /^WEB-1: Task 1/ });
    expect(row.getAttribute('aria-label')).toContain(', blocked');
    expect(within(row).getByRole('img', { name: BLOCKED_TEXT })).toBeTruthy();
    expect(screen.getByRole('group', { name: /^WEB-5: Task 5/ }).getAttribute('aria-label')).not.toContain('blocked');
  });

  it('is not shown for a blocker the person cannot see', () => {
    // Ben is not in the Ops project; make Task 2 live there.
    const store = storeWith('in_progress');
    const hidden = { ...(store.row('issue', issueId(2)) as SyncRow<'issue'>), project_id: id('c3') };
    act(() => store.batch((tx) => tx.putConfirmed('issue', hidden)));
    withIdentity(store, 'list', BEN);
    expect(blockedTitles().sort()).toEqual(['Task 3', 'Task 6']);
  });
});
