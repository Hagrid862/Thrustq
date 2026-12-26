// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, ISSUE, issueRows, issueStore } from '../lib/store/issue-fixture';
import { ANA, BEN, OPS, SECURITY, sidebarRows, TEAM, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { loadIssueBoard } from './lazy-issue-board';
import { ProjectBody, ProjectView } from './project-view';
import { SidebarProvider } from './sidebar-provider';

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));
const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', async () =>
  (await import('../lib/testing/search-params')).navigationMock({ useRouter: () => ({ push: navigation.push }) }),
);

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const pulled: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };

function Providers({
  store,
  userId,
  engine,
  children,
}: {
  store: Store;
  userId: string;
  engine: ReturnType<typeof fakeEngine>;
  children: ReactNode;
}) {
  return (
    <SidebarProvider initialCollapsed={false} initialWidth={null}>
      <StoreProvider store={store}>
        <SyncEngineProvider value={engine as never}>
          <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>{children}</SyncIdentityProvider>
        </SyncEngineProvider>
      </StoreProvider>
    </SidebarProvider>
  );
}

function fakeEngine(status: SyncStatus = pulled) {
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve({ status: 'applied', result: {} }) }));
  return { mutate, getStatus: () => status, subscribeStatus: () => () => {} };
}

function open(prefix: string, { store = issueStore(), status = pulled, firstRun = false, userId = BEN } = {}) {
  const engine = fakeEngine(status);
  render(
    <Providers store={store} userId={userId} engine={engine}>
      <ProjectView workspace="acme" prefix={prefix} firstRun={firstRun} />
    </Providers>,
  );
  return Object.assign(userEvent.setup(), { engine });
}

// The board is loaded on demand; these tests are about the board once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

describe('ProjectView', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/acme/project/WEB');
    setViewportWidth(1440);
    createIssue.open.mockReset();
    navigation.push.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('draws no "new assignment" dot in a project’s list, even for the assignee: the dot is My issues’', () => {
    const store = issueStore();
    store.batch((tx) =>
      tx.replaceConfirmed({ ...issueRows, assignment_marker: [{ ...rows.marker(id('e1'), ISSUE), user_id: BEN }] }),
    );
    open('WEB', { store });
    expect(screen.getByRole('link', { name: 'Fix the login' })).toBeTruthy();
    expect(document.querySelector('[data-new-assignment]')).toBeNull();
    expect(screen.getByRole('group', { name: /Fix the login/ }).getAttribute('aria-label')).not.toContain(
      'new assignment',
    );
  });

  describe('the header', () => {
    it('names the team and the project in the page title, and links to the team', () => {
      open('WEB');
      const title = screen.getByRole('heading', { level: 1 });
      expect(title.textContent).toBe('Web/Triage0/1, 0 of 1 issue done');
      expect(within(title).getByRole('link', { name: 'Web' }).getAttribute('href')).toBe(`/acme/team/${id('b1')}`);
      expect(screen.getByRole('banner')).toBeTruthy();
    });

    describe('progress', () => {
      const withIssues = (statuses: SyncRow<'issue'>['status'][]) => {
        const store = new Store();
        store.batch((tx) => {
          tx.replaceConfirmed({
            ...sidebarRows,
            issue: statuses.map((status, index) => ({
              ...rows.issue(id(`d${index + 1}`), WEBSITE, index + 1),
              status,
            })),
          });
          tx.setStatus('ready');
        });
        return store;
      };

      it('shows done out of total after the name, and reads it as a sentence', () => {
        open('SITE', { store: withIssues(['done', 'todo', 'in_progress', 'canceled']) });
        const title = screen.getByRole('heading', { level: 1 });
        expect(title.textContent).toBe('Web/Website1/3, 1 of 3 issues done');
        expect(within(title).getByText('1/3').getAttribute('aria-hidden')).toBe('true');
      });

      it('changes the moment an issue is finished, and when one is canceled', async () => {
        const store = withIssues(['todo', 'todo']);
        open('SITE', { store });
        expect(screen.getByText('0/2')).toBeTruthy();
        act(() => {
          store.batch((tx) => tx.putConfirmed('issue', { ...rows.issue(id('d1'), WEBSITE, 1), status: 'done' }));
        });
        expect(screen.getByText('1/2')).toBeTruthy();
        act(() => {
          store.batch((tx) => tx.putConfirmed('issue', { ...rows.issue(id('d2'), WEBSITE, 2), status: 'canceled' }));
        });
        expect(screen.getByText('1/1')).toBeTruthy();
      });

      it('shows nothing for a project with no issues to do', () => {
        open('SITE', { store: withIssues([]) });
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Web/Website');
        cleanup();
        open('SITE', { store: withIssues(['canceled']) });
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Web/Website');
      });
    });

    it('marks a private project for screen readers', () => {
      open('SEC');
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Web/Security, private0/1, 0 of 1 issue done');
    });

    it('has the List | Board switch on the list, and a Filter toggle that opens the panel', () => {
      open('WEB');
      const group = screen.getByRole('radiogroup', { name: 'View' });
      expect((within(group).getByRole('radio', { name: 'List' }) as HTMLInputElement).checked).toBe(true);
      expect((within(group).getByRole('radio', { name: 'Board' }) as HTMLInputElement).disabled).toBe(false);
      const filter = screen.getByRole('button', { name: 'Filter' });
      expect(filter.getAttribute('aria-pressed')).toBe('false');
      expect((filter as HTMLButtonElement).disabled).toBe(false);
    });

    it('opens Create issue with this project chosen', async () => {
      const user = open('SEC');
      await user.click(screen.getByRole('banner').querySelector('button[aria-label="Create issue"]') as HTMLElement);
      expect(createIssue.open).toHaveBeenCalledWith({ projectId: SECURITY });
    });

    it('shows only the prefix while the project is loading', () => {
      open('WEB', { store: issueStore(), status: { ...pulled, hasCopy: false } });
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Web/Triage0/1, 0 of 1 issue done');
      cleanup();
      open('ZZZ', { status: { ...pulled, state: 'syncing', hasCopy: false } });
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('ZZZ');
      expect(screen.queryByRole('radiogroup')).toBeNull();
    });
  });

  describe('the list', () => {
    it('shows no empty state and no skeleton when the project has issues', () => {
      open('WEB');
      const main = screen.getByRole('main');
      expect(main.querySelector('[aria-busy]')).toBeNull();
      expect(screen.queryByText('No issues yet')).toBeNull();
    });
  });

  describe('the board', () => {
    const board = () => screen.queryAllByRole('group').filter((group) => group.hasAttribute('data-status'));
    const choose = (name: 'List' | 'Board') => userEvent.setup().click(screen.getByRole('radio', { name }));

    it('opens from the switch with the six status columns, and back to the list', async () => {
      open('WEB');
      expect(board()).toHaveLength(0);
      await choose('Board');
      expect(board()).toHaveLength(6);
      expect((screen.getByRole('radio', { name: 'Board' }) as HTMLInputElement).checked).toBe(true);
      expect(screen.queryByRole('button', { name: /^In Progress, \d+ issues?$/ })).toBeNull();
      await choose('List');
      expect(board()).toHaveLength(0);
      expect(screen.getByRole('button', { name: 'Todo 1 issue' })).toBeTruthy();
    });

    it('is remembered for this project in this browser, and not for the others', async () => {
      open('WEB');
      await choose('Board');
      expect(window.localStorage.getItem(`thrustq:project-layout:${WEB}`)).toBe('board');
      cleanup();
      open('WEB');
      expect(board()).toHaveLength(6);
      expect((screen.getByRole('radio', { name: 'Board' }) as HTMLInputElement).checked).toBe(true);
      cleanup();
      open('SEC');
      expect(board()).toHaveLength(0);
      expect((screen.getByRole('radio', { name: 'List' }) as HTMLInputElement).checked).toBe(true);
    });

    it('shows the list on a phone, which has no board, and keeps the choice for a larger window', async () => {
      window.localStorage.setItem(`thrustq:project-layout:${WEB}`, 'board');
      setViewportWidth(390, 'coarse');
      open('WEB');
      expect(board()).toHaveLength(0);
      expect(screen.queryByRole('radiogroup', { name: 'View' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Todo 1 issue' })).toBeTruthy();
      act(() => setViewportWidth(1440));
      expect(board()).toHaveLength(6);
    });

    it('keeps the board and the icon-only switch in a narrow window with a mouse, like a laptop at 200% zoom (#390)', async () => {
      window.localStorage.setItem(`thrustq:project-layout:${WEB}`, 'board');
      setViewportWidth(640);
      const user = open('WEB');
      expect(board()).toHaveLength(6);
      const group = screen.getByRole('radiogroup', { name: 'View' });
      expect(within(group).getByRole('radio', { name: 'Board' })).toBeTruthy();
      // Icons only: the names are the radios', not visible text.
      expect(group.textContent).toBe('');
      await user.click(within(group).getByRole('radio', { name: 'List' }));
      expect(board()).toHaveLength(0);
      expect(screen.getByRole('button', { name: 'Todo 1 issue' })).toBeTruthy();
    });

    it('draws the switch as icons at desktop width too, among the header’s actions', () => {
      setViewportWidth(1440);
      open('WEB');
      const group = screen.getByRole('radiogroup', { name: 'View' });
      expect(group.textContent).toBe('');
      expect(within(group).getByRole('radio', { name: 'Board' })).toBeTruthy();
    });

    it('shows the empty state of an empty project instead of six empty columns', () => {
      window.localStorage.setItem(`thrustq:project-layout:${WEBSITE}`, 'board');
      open('SITE');
      expect(screen.getByText('No issues yet')).toBeTruthy();
      expect(board()).toHaveLength(0);
    });

    it('opens Create issue with the column status from a column "+"', async () => {
      window.localStorage.setItem(`thrustq:project-layout:${WEB}`, 'board');
      const user = open('WEB');
      await user.click(screen.getByRole('button', { name: 'Create Backlog issue' }));
      expect(createIssue.open).toHaveBeenCalledWith({ projectId: WEB, status: 'backlog' });
    });
  });

  describe('filters', () => {
    const board = () => screen.queryAllByRole('group').filter((group) => group.hasAttribute('data-status'));
    const filterBar = () => screen.queryByRole('list', { name: 'Filters' });

    it('shows no filter bar while no filter is set', () => {
      open('WEB');
      expect(filterBar()).toBeNull();
      expect(screen.getByRole('button', { name: 'Todo 1 issue' })).toBeTruthy();
    });

    it('reads the filters from the address: a reload brings the filtered view back', () => {
      window.history.replaceState(null, '', '/acme/project/WEB?status=todo&priority=medium');
      open('WEB');
      const chips = within(filterBar() as HTMLElement);
      expect(chips.getByRole('button', { name: 'Status: Todo' })).toBeTruthy();
      expect(chips.getByRole('button', { name: 'Priority: Medium' })).toBeTruthy();
      expect(screen.getByRole('link', { name: /Fix the login/ })).toBeTruthy();
      // The count of selected values is on the toggle.
      expect(screen.getByRole('button', { name: /Filter.*2 selected/ })).toBeTruthy();
    });

    it('hides the issues that do not match, and the groups left empty', () => {
      window.history.replaceState(null, '', '/acme/project/WEB?priority=urgent');
      open('WEB');
      expect(screen.queryByRole('link', { name: /Fix the login/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Todo/ })).toBeNull();
    });

    it('says no issues match, keeps the chips, and "Clear filters" brings the list back', async () => {
      window.history.replaceState(null, '', '/acme/project/WEB?status=done');
      const user = open('WEB');
      const main = within(screen.getByRole('main'));
      expect(main.getByText('No issues match these filters')).toBeTruthy();
      expect(main.getByRole('button', { name: 'Status: Done' })).toBeTruthy();

      // The empty state's button and the bar's both clear; the empty state's is the one the flow names.
      await user.click(main.getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement);
      expect(window.location.search).toBe('');
      expect(main.queryByText('No issues match these filters')).toBeNull();
      expect(screen.getByRole('button', { name: 'Todo 1 issue' })).toBeTruthy();
      expect(filterBar()).toBeNull();
    });

    it('removes one chip at a time, with its ×', async () => {
      window.history.replaceState(null, '', '/acme/project/WEB?status=done&priority=medium');
      const user = open('WEB');
      expect(screen.getByText('No issues match these filters')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Remove Status filter' }));
      expect(window.location.search).toBe('?priority=medium');
      expect(screen.queryByText('No issues match these filters')).toBeNull();
      expect(screen.getByRole('link', { name: /Fix the login/ })).toBeTruthy();
    });

    it('shows the empty project’s own state, not no results, when the project has no issues', () => {
      window.history.replaceState(null, '', '/acme/project/SITE?status=done');
      open('SITE');
      expect(screen.getByText('No issues yet')).toBeTruthy();
      expect(screen.queryByText('No issues match these filters')).toBeNull();
    });

    it('keeps every column of a filtered board and says "No issues" in the empty ones', async () => {
      window.localStorage.setItem(`thrustq:project-layout:${WEB}`, 'board');
      window.history.replaceState(null, '', '/acme/project/WEB?status=todo');
      open('WEB');
      expect(board()).toHaveLength(6);
      expect(screen.getAllByText('No issues')).toHaveLength(5);
      expect(
        within(screen.getByRole('group', { name: /^Todo/ })).getByRole('link', { name: /Fix the login/ }),
      ).toBeTruthy();
      expect(within(filterBar() as HTMLElement).getByRole('button', { name: 'Status: Todo' })).toBeTruthy();
    });

    it('keeps the six columns of a board that nothing matches, and "Clear filters" in the bar brings the cards back', async () => {
      window.localStorage.setItem(`thrustq:project-layout:${WEB}`, 'board');
      window.history.replaceState(null, '', '/acme/project/WEB?status=done');
      const user = open('WEB');
      expect(board()).toHaveLength(6);
      expect(screen.getAllByText('No issues')).toHaveLength(6);
      expect(screen.queryByText('No issues match these filters')).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(screen.getAllByText('No issues')).toHaveLength(5);
      expect(screen.getByRole('link', { name: /Fix the login/ })).toBeTruthy();
    });

    it('keeps the filters when switching between the list and the board', async () => {
      window.history.replaceState(null, '', '/acme/project/WEB?priority=medium');
      const user = open('WEB');
      await user.click(screen.getByRole('radio', { name: 'Board' }));
      expect(board()).toHaveLength(6);
      expect(window.location.search).toBe('?priority=medium');
      expect(within(filterBar() as HTMLElement).getByRole('button', { name: 'Priority: Medium' })).toBeTruthy();
      expect(screen.getByRole('link', { name: /Fix the login/ })).toBeTruthy();
      await user.click(screen.getByRole('radio', { name: 'List' }));
      expect(board()).toHaveLength(0);
      expect(within(filterBar() as HTMLElement).getByRole('button', { name: 'Priority: Medium' })).toBeTruthy();
    });

    it('names the people and labels in the chips', () => {
      window.history.replaceState(null, '', `/acme/project/WEB?label=${BUG}&assignee=${BEN},none`);
      open('WEB');
      const chips = within(filterBar() as HTMLElement);
      expect(chips.getByRole('button', { name: 'Label: Bug' })).toBeTruthy();
      expect(chips.getByRole('button', { name: 'Assignee: Ben, No assignee' })).toBeTruthy();
    });

    it('has no project filter: a project’s list is one project', () => {
      window.history.replaceState(null, '', `/acme/project/WEB?project=${WEB}`);
      open('WEB');
      expect(filterBar()).toBeNull();
      expect(screen.getByRole('link', { name: /Fix the login/ })).toBeTruthy();
    });
  });

  describe('an empty project', () => {
    it('says so and offers Create issue, with this project chosen', async () => {
      const user = open('SITE');
      const main = within(screen.getByRole('main'));
      expect(main.getByText('No issues yet')).toBeTruthy();
      await user.click(main.getByRole('button', { name: 'Create issue' }));
      expect(createIssue.open).toHaveBeenCalledWith({ projectId: WEBSITE });
    });

    it('shows the empty state of an empty project while offline', () => {
      open('SITE', { status: { ...pulled, state: 'offline' } });
      expect(screen.getByText('No issues yet')).toBeTruthy();
    });
  });

  describe('the first run', () => {
    it('shows both hints for the empty Triage project', () => {
      open('SITE', { firstRun: true, userId: ANA });
      expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();
      expect(screen.getByText('No issues yet')).toBeTruthy();
    });

    it('shows both hints before the project row has arrived', () => {
      open('NEW', { firstRun: true, userId: ANA, status: { ...pulled, state: 'syncing', hasCopy: false } });
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('NEW');
      expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();
    });

    it('opens Create project with this project’s team, creates it and opens the new project', async () => {
      const user = open('SITE', { firstRun: true, userId: ANA });
      await user.click(screen.getByRole('button', { name: 'Create project' }));
      const dialog = await screen.findByRole('dialog', { name: 'Create project' });
      expect(within(dialog).getByRole('button', { name: /^Team: / })).toBeDefined();
      await user.keyboard('Billing{Enter}');
      await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/acme/project/BIL'));
      expect(user.engine.mutate).toHaveBeenCalledWith('project.create', expect.objectContaining({ team_id: TEAM }));
    });

    it('has no Create project button for someone who is not an owner', () => {
      open('SITE', { firstRun: true });
      expect(screen.getByText('No issues yet')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Create project' })).toBeNull();
    });

    it('lets the data decide: a project with issues is its list', () => {
      open('WEB', { firstRun: true });
      expect(screen.queryByText('No issues yet')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Create project' })).toBeNull();
    });
  });

  describe('loading', () => {
    it('draws the skeleton only after 150 ms', () => {
      vi.useFakeTimers();
      open('ZZZ', { status: { ...pulled, state: 'syncing', hasCopy: false } });
      const busy = screen.getByRole('main').querySelector('[aria-busy="true"]');
      expect(busy).toBeTruthy();
      expect(busy?.querySelectorAll('.h-row')).toHaveLength(0);
      act(() => vi.advanceTimersByTime(149));
      expect(busy?.querySelectorAll('.h-row')).toHaveLength(0);
      act(() => vi.advanceTimersByTime(1));
      expect(busy?.querySelectorAll('.h-row').length).toBeGreaterThan(0);
    });

    it('waits while the local copy is still being read', () => {
      const store = issueStore();
      store.batch((tx) => tx.setStatus('loading'));
      open('WEB', { store });
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).toBeTruthy();
    });
  });

  describe('not found', () => {
    it('is the shell Not found for a project that is not in a copy that has been pulled', () => {
      open('ZZZ');
      expect(screen.getByRole('heading', { level: 1, name: 'Not found' })).toBeTruthy();
    });

    it('waits while the copy is catching up, as a project just created may not have arrived', () => {
      open('ZZZ', { status: { ...pulled, state: 'syncing' } });
      expect(screen.queryByRole('heading', { name: 'Not found' })).toBeNull();
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).toBeTruthy();
    });

    it('is the same page for a private project the person is not in', () => {
      expect(sidebarRows.project.some((row) => row.id === OPS && row.access === 'private')).toBe(true);
      open('OPS');
      expect(screen.getByRole('heading', { level: 1, name: 'Not found' })).toBeTruthy();
      expect(screen.queryByText('Ops')).toBeNull();
    });
  });

  describe('a project that cannot be loaded', () => {
    it('says it is offline when the copy has not arrived and there is no connection', () => {
      open('ZZZ', { status: { ...pulled, state: 'offline', hasCopy: false } });
      expect(screen.getByText("You're offline")).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
    });

    it('offers Reload when sync failed before the project arrived', () => {
      open('ZZZ', { status: { ...pulled, state: 'error', hasCopy: false } });
      expect(screen.getByText("This couldn't be loaded")).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    });
  });
});

describe('ProjectBody', () => {
  afterEach(cleanup);

  it('shows no results with Clear filters', async () => {
    const onClearFilters = vi.fn();
    render(<ProjectBody state="no-results" projectId={WEB} workspace="acme" onClearFilters={onClearFilters} />);
    expect(screen.getByText('No issues match these filters')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });
});
