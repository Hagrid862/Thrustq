// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, pull, rows, upsert } from '../lib/local-db/testing';
import { KEYS, LOGIN, LOOSE, listStore, OLD_TASK } from '../lib/store/list-fixture';
import { ANA, BEN, CAL, sidebarRows } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { SyncStatus } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { CommandMenuProvider } from './command-menu-provider';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { MyIssuesView } from './my-issues-view';

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

function open({
  store = listStore(),
  userId = BEN,
  status = pulled,
}: {
  store?: Store;
  userId?: string;
  status?: SyncStatus;
} = {}) {
  const engine = fakeEngine(status);
  render(
    <ListProviders store={store} userId={userId} engine={engine}>
      <MyIssuesView workspace="acme" />
    </ListProviders>,
  );
  return Object.assign(userEvent.setup(), { engine });
}

/** Opens the command menu with ⌘K and waits for the focus to be in its input. */
async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
}

const rowTitles = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('link')
    .map((link) => link.textContent);
const rowFor = (title: string) => screen.getByRole('link', { name: title }).closest('[data-issue-id]') as HTMLElement;

beforeEach(() => {
  window.history.replaceState(null, '', '/acme/my-issues');
  setViewportWidth(1440);
  createIssue.open.mockReset();
});
afterEach(() => cleanup());

describe('MyIssuesView', () => {
  it('is titled My issues, with Filter and Create issue', async () => {
    const user = open();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('My issues');
    expect((screen.getByRole('button', { name: 'Filter' }) as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByRole('banner').querySelector('button[aria-label="Create issue"]') as HTMLElement);
    expect(createIssue.open).toHaveBeenCalledWith({ projectId: undefined });
  });

  it('lists what is assigned to the person across projects, active work first', () => {
    open();
    // In Progress first, then Todo (equal priority: any order). Other people's issues are not here.
    const titles = rowTitles();
    expect(titles[0]).toBe('Fix the login');
    expect(titles.slice(1).sort()).toEqual(['Rotate keys', 'Wind it down']);
  });

  it('lists another person’s own issues for them, and not Ben’s', () => {
    open({ userId: ANA });
    expect(rowTitles().sort()).toEqual(['Plan the quarter', 'Restore the backup', 'Ship the app']);
  });

  it('shows the project in each row and no assignee', () => {
    open();
    const row = within(rowFor('Rotate keys'));
    expect(row.getByText('Security')).toBeTruthy();
    expect(row.getByText('SEC-1')).toBeTruthy();
    expect(row.queryByRole('button', { name: /^Assignee/ })).toBeNull();
    expect(within(rowFor('Fix the login')).getByText('Triage')).toBeTruthy();
  });

  it('keeps issues of an archived project', () => {
    open();
    const row = within(rowFor('Wind it down'));
    expect(row.getByText('Old')).toBeTruthy();
    expect(row.getByText('OLD-1')).toBeTruthy();
  });

  it('links each row to its issue by ID', () => {
    open();
    expect(screen.getByRole('link', { name: 'Rotate keys' }).getAttribute('href')).toBe('/acme/issue/SEC-1');
  });

  it('has the keyboard of the project list: J moves the selection', async () => {
    const user = open();
    await user.keyboard('j');
    expect(rowFor('Fix the login').getAttribute('data-selected')).not.toBeNull();
    await user.keyboard('j');
    expect(rowFor('Fix the login').getAttribute('data-selected')).toBeNull();
    expect(rowFor(rowTitles()[1] as string).getAttribute('data-selected')).not.toBeNull();
  });

  it('opens the priority picker with P on the selected row, whatever its project', async () => {
    const user = open();
    await user.keyboard('jp');
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('declines A, as there is no assignee cell', async () => {
    const user = open();
    await user.keyboard('ja');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('when nothing is assigned', () => {
    it('says so, with no action', () => {
      open({
        userId: CAL,
        store: listStore({
          team_member: [...sidebarRows.team_member, { ...rows.teamMember(id('b9')), user_id: CAL }],
        }),
      });
      expect(screen.getByText('Nothing assigned to you.')).toBeTruthy();
      expect(within(screen.getByRole('main')).queryByRole('button')).toBeNull();
    });

    it('says the person is in no team, when they are in none', () => {
      open({ userId: CAL });
      expect(screen.getByText("You're not in a team yet. Ask an owner to add you.")).toBeTruthy();
    });
  });

  describe('before the first pull', () => {
    it('shows the skeleton, not the empty state', () => {
      open({ userId: CAL, status: { ...pulled, hasCopy: false } });
      expect(screen.queryByText('Nothing assigned to you.')).toBeNull();
      expect(screen.getByRole('main').querySelector('[aria-busy]')).not.toBeNull();
    });

    it('says it is offline when nothing is on the device and there is no connection', () => {
      open({ userId: CAL, status: { ...pulled, hasCopy: false, state: 'offline' } });
      expect(screen.getByText("You're offline. This opens when you're back online.")).toBeTruthy();
    });
  });

  it('shows an issue assigned on another client after the pull that brings it, and drops one unassigned', () => {
    const store = listStore();
    open({ store });
    expect(rowTitles()).not.toContain('Pick a font');
    const assigned = { ...store.row('issue', LOOSE), assignee_id: BEN } as SyncRow<'issue'>;
    act(() => {
      store.batch((tx) => tx.applyPull(pull('2', [upsert('issue', assigned)])));
    });
    expect(rowTitles()).toContain('Pick a font');
    const unassigned = { ...assigned, assignee_id: null };
    act(() => {
      store.batch((tx) => tx.applyPull(pull('3', [upsert('issue', unassigned)])));
    });
    expect(rowTitles()).not.toContain('Pick a font');
  });
});

describe('MyIssuesView filters', () => {
  const at = (query: string) => window.history.replaceState(null, '', `/acme/my-issues?${query}`);

  it('filters the person’s issues by status, with the chip in the bar', () => {
    at('status=todo');
    open();
    expect(rowTitles().sort()).toEqual(['Rotate keys', 'Wind it down']);
    expect(
      within(screen.getByRole('list', { name: 'Filters' })).getByRole('button', { name: 'Status: Todo' }),
    ).toBeTruthy();
  });

  it('has no assignee filter: the assignee is always the person', () => {
    at(`assignee=${CAL}`);
    open();
    expect(screen.queryByRole('list', { name: 'Filters' })).toBeNull();
    expect(rowTitles()).toContain('Fix the login');
  });

  it('says no issues match, and brings the list back with Clear filters', async () => {
    at('status=done');
    const user = open();
    expect(screen.getByText('No issues match these filters.')).toBeTruthy();
    await user.click(
      within(screen.getByRole('main')).getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement,
    );
    expect(rowTitles()).toContain('Fix the login');
  });

  it('says "Nothing assigned to you" rather than no results when nothing is assigned', () => {
    at('status=done');
    open({ store: listStore({ issue: [] }) });
    expect(screen.getByText('Nothing assigned to you.')).toBeTruthy();
    expect(screen.queryByText('No issues match these filters.')).toBeNull();
  });
});

describe('new assignments (F16, D24)', () => {
  const marker = (markerId: string, issueId: string, seen = false) => ({
    ...rows.marker(markerId, issueId),
    user_id: BEN,
    assignment_seen_at: seen ? '2026-12-09T09:00:00.000Z' : null,
  });
  /** Ben has two new assignments (Fix the login, Rotate keys) and has seen the third (Wind it down). */
  const withMarkers = () =>
    listStore({
      assignment_marker: [marker(id('e1'), LOGIN), marker(id('e2'), KEYS), marker(id('e3'), OLD_TASK, true)],
    });
  const dots = () => [...document.querySelectorAll('[data-new-assignment]')];
  const markAll = () => screen.queryByRole('button', { name: 'Mark all as seen' });

  it('draws a dot on the rows of new assignments only, and says so in the row’s name', () => {
    open({ store: withMarkers() });
    expect(dots()).toHaveLength(2);
    for (const title of ['Fix the login', 'Rotate keys']) {
      expect(rowFor(title).querySelector('[data-new-assignment]'), title).not.toBeNull();
      expect(rowFor(title).getAttribute('aria-label'), title).toContain('new assignment');
    }
    expect(rowFor('Wind it down').querySelector('[data-new-assignment]')).toBeNull();
    expect(rowFor('Wind it down').getAttribute('aria-label')).not.toContain('new assignment');
    // The dot is decoration: the row's name carries "new assignment".
    expect(screen.queryByRole('img', { name: 'New assignment' })).toBeNull();
  });

  it('draws no dot, and no button, when nothing is new', () => {
    open();
    expect(dots()).toHaveLength(0);
    expect(markAll()).toBeNull();
  });

  it('draws no dot for a marker that is another person’s', () => {
    open({
      store: listStore({ assignment_marker: [{ ...marker(id('e4'), LOGIN), user_id: ANA }] }),
    });
    expect(dots()).toHaveLength(0);
  });

  it('has "Mark all as seen" left of Filter while something is new', () => {
    open({ store: withMarkers() });
    const header = screen.getByRole('banner');
    const names = within(header)
      .getAllByRole('button')
      .map((button) => button.textContent || button.getAttribute('aria-label'));
    expect(names.indexOf('Mark all as seen')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('Mark all as seen')).toBeLessThan(names.findIndex((name) => name?.startsWith('Filter')));
  });

  it('queues one assignment.mark_all_seen, clears the dots and the button, says so and moves focus to the list', async () => {
    const store = withMarkers();
    const user = open({ store });
    // What the sync engine's optimistic change does: every marker of the person seen at once.
    (user.engine.mutate as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (name: string) => {
      if (name === 'assignment.mark_all_seen') {
        act(() =>
          store.batch((tx) => {
            for (const row of store.visible.assignment_marker.values()) {
              tx.putConfirmed('assignment_marker', { ...row, assignment_seen_at: '2026-12-13T09:00:00.000Z' });
            }
          }),
        );
      }
      return { mutationId: 'm1', settled: Promise.resolve({ status: 'applied', result: {} }) };
    });

    await user.click(screen.getByRole('button', { name: 'Mark all as seen' }));

    expect(user.engine.mutate).toHaveBeenCalledTimes(1);
    expect(user.engine.mutate).toHaveBeenCalledWith('assignment.mark_all_seen', {});
    expect(dots()).toHaveLength(0);
    expect(markAll()).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Marked all as seen');
    await waitFor(() => expect(document.activeElement?.closest('[data-issue-id]')).not.toBeNull());
  });

  it('has no button while sync is stopped: nothing could be sent', () => {
    open({ store: withMarkers(), status: { ...pulled, stopped: 'unauthorized' } as SyncStatus });
    expect(dots()).toHaveLength(2);
    expect(markAll()).toBeNull();
  });

  it('has the command in ⌘K only while something is new', async () => {
    const store = withMarkers();
    const engine = fakeEngine();
    const user = userEvent.setup();
    render(
      <ListProviders store={store} userId={BEN} engine={engine}>
        <CommandMenuProvider>
          <MyIssuesView workspace="acme" />
        </CommandMenuProvider>
      </ListProviders>,
    );
    await openMenu(user);
    await user.keyboard('mark all');
    const option = await screen.findByRole('option', { name: /Mark all as seen/ });
    await user.click(option);
    expect(engine.mutate).toHaveBeenCalledWith('assignment.mark_all_seen', {});
  });

  it('is found by the start of its title, from the second word: other words and `mark` alone plus Enter send nothing', async () => {
    const engine = fakeEngine();
    const user = userEvent.setup();
    render(
      <ListProviders store={withMarkers()} userId={BEN} engine={engine}>
        <CommandMenuProvider>
          <MyIssuesView workspace="acme" />
        </CommandMenuProvider>
      </ListProviders>,
    );
    for (const query of ['read', 'seen', 'all', 'assign', 'assignments', 'new', 'm', 'mark', 'marked']) {
      await openMenu(user);
      await user.keyboard(query);
      expect(screen.queryByRole('option', { name: /Mark all as seen/ }), query).toBeNull();
      await user.keyboard('{Enter}');
      // Enter may have run another command (`new` finds Create issue) and closed the menu; else ⌘K closes it.
      if (screen.queryByRole('dialog', { name: 'Command menu' })) await user.keyboard('{Control>}k{/Control}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull());
    }
    expect(engine.mutate).not.toHaveBeenCalled();
    // The start of the title, from its second word on, finds it.
    await openMenu(user);
    await user.keyboard('mark a');
    expect(await screen.findByRole('option', { name: /Mark all as seen/ })).toBeTruthy();
    // Ten openings of the menu: about a second on a laptop, near the default limit on a busy CI runner.
  }, 20_000);
});
