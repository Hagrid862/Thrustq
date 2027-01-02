// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IssuePriority, IssueStatus, SyncRow } from '@thrustq/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, DOCS, FEATURE, ISSUE, issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine } from './issue-picker-testing';
import { loadIssueBoard } from './lazy-issue-board';
import { ProjectBoard } from './project-board';

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
// The command menu can leave the page (deleting and duplicating an issue), so it asks for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));

const issueId = (n: number) => id(`1${n.toString(16).padStart(5, '0')}`);

function issue(n: number, status: IssueStatus, overrides: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> {
  return { ...rows.issue(issueId(n), WEB, n), title: `Task ${n}`, status, ...overrides };
}

function storeWith(
  issues: SyncRow<'issue'>[],
  extra: Partial<typeof issueRows> & { comment?: SyncRow<'comment'>[] } = {},
) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: issues, issue_label: [], ...extra });
    tx.setStatus('ready');
  });
  return store;
}

function renderBoard(store: Store) {
  render(
    <StoreProvider store={store}>
      <ProjectBoard projectId={WEB} workspace="acme" />
    </StoreProvider>,
  );
  return userEvent.setup();
}

const column = (name: string) => screen.getByRole('group', { name });
const titlesIn = (name: string) =>
  within(column(name))
    .queryAllByRole('link')
    .map((link) => link.textContent);

// The board is loaded on demand; these tests are about the board once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

beforeEach(() => {
  setViewportWidth(1440);
  createIssue.open.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('columns', () => {
  it('lists all six statuses in workflow order, Backlog to Canceled', () => {
    renderBoard(storeWith([issue(1, 'todo')]));
    const names = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.getAttribute('aria-label'));
    expect(names).toEqual([
      'Backlog 0 issues',
      'Todo 1 issue',
      'In Progress 0 issues',
      'In Review 0 issues',
      'Done 0 issues',
      'Canceled 0 issues',
    ]);
  });

  it('keeps every column, with "No issues" in the empty ones', () => {
    renderBoard(storeWith([issue(1, 'todo')]));
    expect(screen.getAllByRole('group')).toHaveLength(6);
    expect(within(column('Backlog 0 issues')).getByText('No issues')).toBeTruthy();
    expect(within(column('Todo 1 issue')).queryByText('No issues')).toBeNull();
  });

  it('shows Done and Canceled open, with their cards', () => {
    renderBoard(storeWith([issue(1, 'done'), issue(2, 'canceled')]));
    expect(titlesIn('Done 1 issue')).toEqual(['Task 1']);
    expect(titlesIn('Canceled 1 issue')).toEqual(['Task 2']);
  });

  it('sorts a column by priority, then newest', () => {
    const at = (day: number) => `2026-12-0${day}T09:00:00.000Z`;
    const p = (priority: IssuePriority) => ({ priority });
    renderBoard(
      storeWith([
        issue(1, 'todo', { ...p('none'), created_at: at(5) }),
        issue(2, 'todo', { ...p('urgent'), created_at: at(1) }),
        issue(3, 'todo', { ...p('medium'), created_at: at(2) }),
        issue(4, 'todo', { ...p('medium'), created_at: at(4) }),
      ]),
    );
    expect(titlesIn('Todo 4 issues')).toEqual(['Task 2', 'Task 4', 'Task 3', 'Task 1']);
  });

  it('opens the create issue form with the column status from its "+"', async () => {
    const user = renderBoard(storeWith([issue(1, 'todo')]));
    await user.click(within(column('In Review 0 issues')).getByRole('button', { name: 'Create In Review issue' }));
    expect(createIssue.open).toHaveBeenCalledWith({ projectId: WEB, status: 'in_review' });
  });

  it('moves a card to its new column when its status changes', () => {
    const store = storeWith([issue(1, 'todo')]);
    renderBoard(store);
    act(() => {
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [issue(1, 'in_progress')], issue_label: [] }));
    });
    expect(titlesIn('In Progress 1 issue')).toEqual(['Task 1']);
    expect(within(column('Todo 0 issues')).getByText('No issues')).toBeTruthy();
  });

  it('marks each column for a drop target and each card for a drag handle to find (#191)', () => {
    renderBoard(storeWith([issue(1, 'todo')]));
    expect(column('Todo 1 issue').getAttribute('data-status')).toBe('todo');
    expect(document.querySelector(`[data-issue-id="${issueId(1)}"]`)).not.toBeNull();
  });
});

describe('cards', () => {
  it('links to the issue and shows priority, ID, title and assignee', () => {
    renderBoard(storeWith(issueRows.issue));
    const link = within(column('Todo 1 issue')).getByRole('link', { name: 'Fix the login' });
    expect(link.getAttribute('href')).toBe('/acme/issue/WEB-42');
    const card = link.parentElement as HTMLElement;
    expect(within(card).getByText('WEB-42')).toBeTruthy();
    expect(within(card).getByRole('img', { name: 'Medium' })).toBeTruthy();
    expect(within(card).getByRole('img', { name: /Ben/ })).toBeTruthy();
  });

  it('shows WEB-? for an issue the server has not numbered yet', () => {
    renderBoard(storeWith([issue(0, 'todo', { number: 0 })]));
    expect(screen.getByText('WEB-?')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Task 0' }).getAttribute('href')).toBe(`/acme/issue/${issueId(0)}`);
  });

  it('shows two labels and a "+n" chip for the rest', () => {
    renderBoard(
      storeWith(issueRows.issue, {
        issue_label: [BUG, FEATURE, DOCS].map((labelId, index) => ({
          ...rows.issueLabel(id(`f${index + 2}`), ISSUE),
          label_id: labelId,
        })),
      }),
    );
    const card = screen.getByRole('link', { name: 'Fix the login' }).parentElement as HTMLElement;
    expect(within(card).getByText('Bug')).toBeTruthy();
    expect(within(card).getByText('Docs')).toBeTruthy();
    expect(within(card).queryByText('Feature')).toBeNull();
    expect(within(card).getByText('1 more label')).toBeTruthy();
  });

  it('has no detail row when the issue has no due date, sub-issues or comments', () => {
    renderBoard(storeWith([issue(1, 'todo')]));
    const card = screen.getByRole('link', { name: 'Task 1' }).parentElement as HTMLElement;
    expect(card.querySelector('svg[class*="tabler"]')).toBeNull();
    expect(within(card).queryByText(/Due|comment|sub-issues/)).toBeNull();
  });

  it('reads the due date, sub-issue progress and comment count', () => {
    // The year is left out for this year's dates, so the clock is pinned.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T12:00:00') });
    const parent = issue(1, 'todo', { due_date: '2026-12-12' });
    const store = storeWith(
      [parent, issue(2, 'done', { parent_id: parent.id }), issue(3, 'todo', { parent_id: parent.id })],
      {
        comment: [
          rows.comment(id('c1'), parent.id),
          rows.comment(id('c2'), parent.id),
          rows.comment(id('c3'), parent.id),
        ],
      },
    );
    renderBoard(store);
    const card = screen.getByRole('link', { name: 'Task 1' }).parentElement as HTMLElement;
    expect(within(card).getByText('Dec 12')).toBeTruthy();
    expect(within(card).getByText('Due Dec 12', { exact: false })).toBeTruthy();
    expect(within(card).getByText('1/2')).toBeTruthy();
    expect(within(card).getByText('1 of 2 sub-issues done')).toBeTruthy();
    expect(within(card).getByText('3')).toBeTruthy();
    expect(within(card).getByText('3 comments')).toBeTruthy();
  });

  it('says "1 comment" for one', () => {
    renderBoard(storeWith([issue(1, 'todo')], { comment: [rows.comment(id('c1'), issueId(1))] }));
    expect(screen.getByText('1 comment')).toBeTruthy();
  });

  it('shows a changed title in place', () => {
    const store = storeWith([issue(1, 'todo'), issue(2, 'todo')]);
    renderBoard(store);
    const second = screen.getByRole('link', { name: 'Task 2' }).parentElement;
    act(() => {
      store.batch((tx) =>
        tx.replaceConfirmed({
          ...issueRows,
          issue: [issue(1, 'todo', { title: 'Renamed' }), issue(2, 'todo')],
          issue_label: [],
        }),
      );
    });
    expect(screen.getByRole('link', { name: 'Renamed' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Task 2' }).parentElement).toBe(second);
  });
});

describe('virtualization', () => {
  const COUNT = 1_000;
  // All in one column: the worst case for one column (the budget is 1,000 issues in a project).
  const many = Array.from({ length: COUNT }, (_, index) =>
    issue(index + 1, 'todo', {
      priority: 'none',
      created_at: new Date(Date.UTC(2026, 11, 1) + index * 1000).toISOString(),
    }),
  );
  const drawn = () => titlesIn('Todo 1000 issues');

  it('draws only the cards near the viewport', () => {
    renderBoard(storeWith(many));
    expect(drawn().length).toBeGreaterThan(5);
    expect(drawn().length).toBeLessThan(40);
    // The count in the header and the set size still say how many there are.
    const first = within(column('Todo 1000 issues')).getAllByRole('listitem')[0] as HTMLElement;
    expect(first.getAttribute('aria-setsize')).toBe('1000');
    expect(first.getAttribute('aria-posinset')).toBe('1');
  });

  it('keeps the height of the cards it does not draw, so the scrollbar is the whole column', () => {
    renderBoard(storeWith(many));
    const list = column('Todo 1000 issues').querySelector('ul') as HTMLElement;
    const spacers = [...list.children].filter((child) => child.getAttribute('aria-hidden') === 'true');
    const bottom = Number.parseInt((spacers.at(-1) as HTMLElement).style.height, 10);
    expect(bottom).toBeGreaterThan(100_000);
  });

  it('draws the cards that scroll into view and drops the ones that left', () => {
    renderBoard(storeWith(many));
    expect(drawn()[0]).toBe('Task 1000');
    const list = column('Todo 1000 issues').querySelector('ul') as HTMLElement;
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: -50_000 } as DOMRect);
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
    expect(drawn()).not.toContain('Task 1000');
    expect(drawn().length).toBeGreaterThan(5);
    expect(drawn().length).toBeLessThan(40);
  });

  it('draws the other columns on their own, so one long column does not cost them', () => {
    renderBoard(storeWith([...many, issue(2000, 'in_progress')]));
    expect(titlesIn('In Progress 1 issue')).toEqual(['Task 2000']);
  });
});

describe('dragging a card (#192)', () => {
  function renderEditable(store: Store) {
    render(
      <StoreProvider store={store}>
        <SyncIdentityProvider value={{ userId: id('a1'), workspaceId: id('1') }}>
          <SyncEngineProvider value={fakeEngine().engine}>
            <ProjectBoard projectId={WEB} workspace="acme" />
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
  }
  const slot = () => within(column('Todo 1 issue')).getByRole('listitem');

  it('makes each card a draggable issue that stays a plain list item, the selection’s tab stop', async () => {
    renderEditable(storeWith([issue(1, 'todo')]));
    await waitFor(() => expect(slot().getAttribute('aria-describedby')).not.toBeNull());
    expect(slot().getAttribute('aria-roledescription')).toBe('draggable issue');
    // The library must not turn the item into a button: the card is the board's one tab stop (#191), its link is not.
    expect(slot().getAttribute('role')).toBe('listitem');
    expect(slot().getAttribute('tabindex')).toBe('0');
    expect(within(slot()).getByRole('link').tabIndex).toBe(-1);
  });

  it('tells screen reader users what dragging does, and has a polite live region for the moves', async () => {
    renderEditable(storeWith([issue(1, 'todo')]));
    await waitFor(() => expect(slot().getAttribute('aria-describedby')).not.toBeNull());
    const description = document.getElementById(slot().getAttribute('aria-describedby') as string);
    expect(description?.textContent).toMatch(/^Press Space to pick the card up/);
    const live = document.querySelector('[id^="dnd-kit-announcement"]');
    expect(live?.getAttribute('aria-live')).toBe('polite');
  });

  it('allows dragging only when the copy can be changed', async () => {
    renderEditable(storeWith([issue(1, 'todo')]));
    await waitFor(() => expect(slot().getAttribute('aria-disabled')).toBe('false'));
    cleanup();
    renderBoard(storeWith([issue(1, 'todo')]));
    await waitFor(() => expect(slot().getAttribute('aria-disabled')).toBe('true'));
  });

  it('keeps the card as a link: a click still opens the issue', () => {
    renderEditable(storeWith([issue(1, 'todo')]));
    expect(within(slot()).getByRole('link', { name: 'Task 1' }).getAttribute('draggable')).toBe('false');
  });
});
