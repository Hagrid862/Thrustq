// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IssueStatus, SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFromFields, type IssueFilters } from '../lib/filters/model';
import { ANA, BEN, id, rows, WEB, WORKSPACE } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, DOCS, FEATURE, ISSUE, issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { fakeEngine, pulled } from './list-view-testing';
import { ProjectIssueList } from './project-issue-list';

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
// The "⋯" menu and `⌘K` can leave the page (deleting and duplicating an issue), so they ask for the router.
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
  extra: Partial<typeof issueRows> & { group_collapse?: SyncRow<'group_collapse'>[] } = {},
) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: issues, issue_label: [], ...extra });
    tx.setStatus('ready');
  });
  return store;
}

function renderList(store: Store, props: { filters?: IssueFilters } = {}) {
  render(
    <StoreProvider store={store}>
      <div data-testid="scroller" style={{ overflow: 'auto', height: 400 }}>
        <ProjectIssueList projectId={WEB} workspace="acme" {...props} />
      </div>
    </StoreProvider>,
  );
  return userEvent.setup();
}

const rowTitles = () => screen.queryAllByRole('link').map((link) => link.textContent);

beforeEach(() => {
  setViewportWidth(1440);
  createIssue.open.mockReset();
});
afterEach(() => {
  cleanup();
  // Which groups are open is remembered per list: a test starts with every group as a first visit does.
  clearSelectionMemory();
});

describe('groups', () => {
  const issues = [
    issue(1, 'backlog'),
    issue(2, 'done'),
    issue(3, 'in_progress'),
    issue(4, 'todo'),
    issue(5, 'canceled'),
    issue(6, 'in_review'),
  ];

  it('lists a header per status, active work first', () => {
    renderList(storeWith(issues));
    const names = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
    expect(names).toEqual(['In Progress 1', 'In Review 1', 'Todo 1', 'Backlog 1', 'Done 1', 'Canceled 1']);
  });

  it('opens every group but Done and Canceled', () => {
    renderList(storeWith(issues));
    expect(screen.getByRole('button', { name: 'In Progress 1 issue' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Backlog 1 issue' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Done 1 issue' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: 'Canceled 1 issue' }).getAttribute('aria-expanded')).toBe('false');
    expect(rowTitles()).toEqual(['Task 3', 'Task 6', 'Task 4', 'Task 1']);
  });

  it('opens and closes a group from its header', async () => {
    const user = renderList(storeWith(issues));
    await user.click(screen.getByRole('button', { name: 'Done 1 issue' }));
    expect(screen.getByRole('button', { name: 'Done 1 issue' }).getAttribute('aria-expanded')).toBe('true');
    expect(rowTitles()).toContain('Task 2');
    await user.click(screen.getByRole('button', { name: 'In Progress 1 issue' }));
    expect(rowTitles()).not.toContain('Task 3');
  });

  it('toggles with the keyboard', async () => {
    const user = renderList(storeWith(issues));
    screen.getByRole('button', { name: 'Canceled 1 issue' }).focus();
    await user.keyboard('{Enter}');
    expect(rowTitles()).toContain('Task 5');
    await user.keyboard(' ');
    expect(rowTitles()).not.toContain('Task 5');
  });

  it('keeps the groups the person opened or closed when the list is visited again in the session', async () => {
    const store = storeWith(issues);
    const user = renderList(store);
    await user.click(screen.getByRole('button', { name: 'Done 1 issue' }));
    cleanup();
    renderList(store);
    expect(screen.getByRole('button', { name: 'Done 1 issue' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('starts with Done and Canceled collapsed after a reload (nothing is remembered)', async () => {
    const store = storeWith(issues);
    const user = renderList(store);
    await user.click(screen.getByRole('button', { name: 'Done 1 issue' }));
    cleanup();
    clearSelectionMemory();
    renderList(store);
    expect(screen.getByRole('button', { name: 'Done 1 issue' }).getAttribute('aria-expanded')).toBe('false');
  });

  describe('the account’s saved groups (#449)', () => {
    const collapse = (n: number, status: IssueStatus, collapsed: boolean, userId = ANA): SyncRow<'group_collapse'> => ({
      id: id(`c${n}`),
      workspace_id: WORKSPACE,
      user_id: userId,
      status,
      collapsed,
    });
    const withAccount = (store: Store, engine = fakeEngine()) => {
      render(
        <StoreProvider store={store}>
          <SyncEngineProvider value={engine as never}>
            <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
              <ProjectIssueList projectId={WEB} workspace="acme" />
            </SyncIdentityProvider>
          </SyncEngineProvider>
        </StoreProvider>,
      );
      return userEvent.setup();
    };
    const expanded = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-expanded');

    it('starts a list with nothing remembered from the person’s own rows, and Done and Canceled stay the default', () => {
      const store = storeWith(issues, {
        group_collapse: [collapse(1, 'backlog', true), collapse(2, 'done', false), collapse(3, 'todo', true, BEN)],
      });
      withAccount(store);
      expect(expanded('Backlog 1 issue')).toBe('false');
      expect(expanded('Done 1 issue')).toBe('true');
      expect(expanded('Canceled 1 issue')).toBe('false');
      expect(expanded('Todo 1 issue')).toBe('true');
      expect(expanded('In Progress 1 issue')).toBe('true');
    });

    it('follows the account when the rows arrive after the list is on screen (a new browser’s first pull)', () => {
      const store = storeWith(issues);
      withAccount(store);
      expect(expanded('Backlog 1 issue')).toBe('true');
      act(() => store.batch((tx) => tx.putConfirmed('group_collapse', collapse(1, 'backlog', true))));
      expect(expanded('Backlog 1 issue')).toBe('false');
    });

    it('saves a group the person opens or closes, and only that group', async () => {
      const engine = fakeEngine();
      const user = withAccount(storeWith(issues), engine);
      await user.click(screen.getByRole('button', { name: 'Done 1 issue' }));
      await user.click(screen.getByRole('button', { name: 'Todo 1 issue' }));
      expect(engine.mutate.mock.calls).toEqual([
        ['preference.set_group_collapsed', { status: 'done', collapsed: false }],
        ['preference.set_group_collapsed', { status: 'todo', collapsed: true }],
      ]);
    });

    it('keeps the choice in this list but does not save it while sync is stopped (the sign-in is not confirmed)', async () => {
      const engine = fakeEngine({ ...pulled, stopped: 'unauthorized' });
      const user = withAccount(storeWith(issues), engine);
      await user.click(screen.getByRole('button', { name: 'Done 1 issue' }));
      expect(expanded('Done 1 issue')).toBe('true');
      expect(engine.mutate).not.toHaveBeenCalled();
    });

    it('lets this session’s choice for a list win over a change that arrives later, and the next list follow it', async () => {
      const store = storeWith(issues);
      const user = withAccount(store);
      await user.click(screen.getByRole('button', { name: 'Done 1 issue' }));
      act(() => store.batch((tx) => tx.putConfirmed('group_collapse', collapse(1, 'done', true))));
      expect(expanded('Done 1 issue')).toBe('true');
      cleanup();
      clearSelectionMemory();
      withAccount(store);
      expect(expanded('Done 1 issue')).toBe('false');
    });
  });

  it('counts a single issue as "1 issue" and several as "n issues"', () => {
    renderList(storeWith([issue(1, 'todo'), issue(2, 'todo')]));
    expect(screen.getByRole('button', { name: 'Todo 2 issues' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Done 0 issues' })).toBeTruthy();
  });

  it('keeps empty groups unless the list is filtered', () => {
    const store = storeWith([issue(1, 'todo')]);
    renderList(store);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(6);
    cleanup();
    renderList(store, { filters: filtersFromFields({ status: ['todo'] }) });
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
  });

  it('shows only the issues that match the filters, and hides the groups left empty', () => {
    const store = storeWith([
      issue(1, 'todo', { priority: 'urgent' }),
      issue(2, 'todo', { priority: 'low' }),
      issue(3, 'in_progress', { priority: 'urgent' }),
    ]);
    renderList(store, { filters: filtersFromFields({ priority: ['urgent'] }) });
    expect(screen.getByRole('link', { name: /Task 1/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Task 3/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Task 2/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Todo 1 issue' })).toBeTruthy();
  });

  it('opens the create issue form with the group status from its "+"', async () => {
    const user = renderList(storeWith(issues));
    await user.click(screen.getByRole('button', { name: 'Create Backlog issue' }));
    expect(createIssue.open).toHaveBeenCalledWith({ projectId: WEB, status: 'backlog' });
  });

  it('keeps "+" out of the toggle button', () => {
    renderList(storeWith(issues));
    const heading = screen.getByRole('heading', { name: 'In Progress 1' });
    expect(within(heading).queryByRole('button', { name: /Create/ })).toBeNull();
  });
});

describe('rows', () => {
  it('links to the issue by its ID and shows ID, status, priority, title, labels, assignee and date', () => {
    const store = new Store();
    store.batch((tx) => {
      tx.replaceConfirmed({ ...issueRows, issue_label: [{ ...rows.issueLabel(id('f2'), ISSUE), label_id: BUG }] });
      tx.setStatus('ready');
    });
    renderList(store);
    const link = screen.getByRole('link', { name: 'Fix the login' });
    expect(link.getAttribute('href')).toBe('/acme/issue/WEB-42');
    const row = link.parentElement as HTMLElement;
    expect(within(row).getByText('WEB-42')).toBeTruthy();
    expect(within(row).getByRole('img', { name: 'Todo' })).toBeTruthy();
    expect(within(row).getByRole('img', { name: 'Medium' })).toBeTruthy();
    expect(within(row).getByText('Bug')).toBeTruthy();
    expect(within(row).getByRole('img', { name: /Ben/ })).toBeTruthy();
    expect(row.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-08T09:00:00.000Z');
  });

  it('shows two labels and a "+n" chip for the rest', () => {
    const store = new Store();
    store.batch((tx) => {
      tx.replaceConfirmed({
        ...issueRows,
        issue_label: [BUG, FEATURE, DOCS].map((labelId, index) => ({
          ...rows.issueLabel(id(`f${index + 2}`), ISSUE),
          label_id: labelId,
        })),
      });
      tx.setStatus('ready');
    });
    renderList(store);
    const row = screen.getByRole('link', { name: 'Fix the login' }).parentElement as HTMLElement;
    expect(within(row).getByText('Bug')).toBeTruthy();
    expect(within(row).getByText('Docs')).toBeTruthy();
    expect(within(row).queryByText('Feature')).toBeNull();
    expect(within(row).getByText('1 more label')).toBeTruthy();
  });

  it('shows WEB-? for an issue the server has not numbered yet', () => {
    renderList(storeWith([issue(0, 'todo', { number: 0 })]));
    expect(screen.getByText('WEB-?')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Task 0' }).getAttribute('href')).toBe(`/acme/issue/${issueId(0)}`);
  });

  it('shows a changed title in place', () => {
    const store = storeWith([issue(1, 'todo'), issue(2, 'todo')]);
    renderList(store);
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

  it('moves an issue to its new group when its status changes', () => {
    const store = storeWith([issue(1, 'todo')]);
    renderList(store);
    expect(screen.getByRole('button', { name: 'Todo 1 issue' })).toBeTruthy();
    act(() => {
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [issue(1, 'in_progress')], issue_label: [] }));
    });
    expect(screen.getByRole('button', { name: 'In Progress 1 issue' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Todo 0 issues' })).toBeTruthy();
  });
});

describe('virtualization', () => {
  const COUNT = 1_000;
  // 600 of the 1,000 are open groups; the rest start collapsed.
  const many = Array.from({ length: COUNT }, (_, index) =>
    issue(index + 1, (['in_progress', 'todo', 'backlog', 'done', 'canceled'] as const)[index % 5] as IssueStatus),
  );

  it('draws only the rows near the viewport, not all of the open ones', () => {
    renderList(storeWith(many));
    // 600 issues are in open groups. A 768 px window shows about 21 rows; the overscan adds about 16.
    const drawn = rowTitles().length;
    expect(drawn).toBeGreaterThan(10);
    expect(drawn).toBeLessThan(60);
  });

  it('still tells how many issues each group holds', () => {
    renderList(storeWith(many));
    expect(screen.getByRole('button', { name: 'In Progress 200 issues' })).toBeTruthy();
  });

  it('keeps the height of the rows it does not draw, so the scrollbar is the whole list', () => {
    renderList(storeWith(many));
    const list = screen.getByTestId('scroller').firstElementChild as HTMLElement;
    const spacers = [...list.children].filter((child) => child.getAttribute('aria-hidden') === 'true');
    const bottom = Number.parseInt((spacers.at(-1) as HTMLElement).style.height, 10);
    // 600 open rows and 6 headers: 600 * 36 + 6 * 32 = 21,792 px in all, nearly all of it below the first screen.
    expect(bottom).toBeGreaterThan(20_000);
  });

  it('draws the rows that scroll into view and drops the ones that left', () => {
    renderList(storeWith(many));
    const scroller = screen.getByTestId('scroller');
    const list = scroller.firstElementChild as HTMLElement;
    // In Progress is open and newest first: Task 996 leads, and the last open group's rows are far below.
    expect(rowTitles()[0]).toBe('Task 996');
    expect(rowTitles()).not.toContain('Task 2');

    // jsdom has no layout: say where the list's top is for a scroll of 9,000 px.
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: -9_000 } as DOMRect);
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(rowTitles()).not.toContain('Task 996');
    expect(rowTitles().length).toBeLessThan(60);
    expect(rowTitles().length).toBeGreaterThan(10);
  });

  it('does not re-render the list while scrolling within the drawn range', () => {
    renderList(storeWith(many));
    const scroller = screen.getByTestId('scroller');
    const list = scroller.firstElementChild as HTMLElement;
    const first = screen.getByRole('link', { name: 'Task 996' }).parentElement;
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: -10 } as DOMRect);
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getByRole('link', { name: 'Task 996' }).parentElement).toBe(first);
  });
});
