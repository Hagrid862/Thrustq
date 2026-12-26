// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, TEAM } from '../lib/local-db/testing';
import { CURRENT, cyclePagesRows, cyclePagesStore, NOW, UPCOMING } from '../lib/store/cycle-pages-fixture';
import { ANA, BEN, CAL, OTHER_TEAM, sidebarRows } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { SyncStatus } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { CycleView } from './cycle-view';
import { loadIssueBoard } from './lazy-issue-board';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';

// #427: a cycle's page. The fixture says which issue is where: Ben sees 1 of 4 done in the running cycle, Ana 2 of 5.

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

function open(
  number: number,
  {
    store = cyclePagesStore(),
    userId = BEN,
    teamId = TEAM,
    status = pulled,
  }: { store?: Store; userId?: string; teamId?: string; status?: SyncStatus } = {},
) {
  render(
    <ListProviders store={store} userId={userId} engine={fakeEngine(status)}>
      <CycleView workspace="acme" teamId={teamId} number={number} />
    </ListProviders>,
  );
  return userEvent.setup();
}

const title = () => screen.getByRole('heading', { level: 1 });
const rowTitles = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('link')
    .map((link) => link.textContent);
/** Done and Canceled start collapsed in a list: opens them, so every row is in the page. */
async function showAll(user: ReturnType<typeof userEvent.setup>) {
  for (const header of screen.queryAllByRole('button', { name: /^(Done|Canceled) \d+ issues?$/ })) {
    if (header.getAttribute('aria-expanded') === 'false') await user.click(header);
  }
}
const columns = () => screen.queryAllByRole('group').filter((group) => group.hasAttribute('data-status'));

// The board is loaded on demand; these tests are about the board once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  window.history.replaceState(null, '', '/acme/team/cycle');
  window.localStorage.clear();
  setViewportWidth(1440);
  createIssue.open.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('CycleView header', () => {
  it('reads the team, Cycles, the cycle, its dates, "Current" and the progress done out of total', () => {
    open(2);
    for (const text of ['Web', 'Cycles', 'Cycle 2', 'Dec 14 – Dec 27', 'Current', '1 of 4 issues done']) {
      expect(title().textContent, text).toContain(text);
    }
    // The visible facts are in the summary over the list, with the way to the details.
    const summary = screen.getByRole('region', { name: 'Cycle summary' });
    for (const text of ['Current', 'Dec 14 – Dec 27', '1 of 4 done']) expect(summary.textContent).toContain(text);
    expect(within(summary).getByRole('button', { name: 'Cycle details' })).toBeDefined();
    expect(within(title()).getByRole('link', { name: 'Web' }).getAttribute('href')).toBe(`/acme/team/${TEAM}`);
    expect(within(title()).getByRole('link', { name: 'Cycles' }).getAttribute('href')).toBe(
      `/acme/team/${TEAM}/cycles`,
    );
  });

  it('leaves the "Cycles" link to the drawer on a phone, where the sidebar has it (#589)', () => {
    open(2);
    expect(within(title()).getByRole('link', { name: 'Cycles' }).className).toContain('max-md:hidden');
  });

  it('counts for an owner what the member can’t see: the same cycle is 2 of 5', () => {
    open(2, { userId: ANA });
    expect(screen.getByRole('region', { name: 'Cycle summary' }).textContent).toContain('2 of 5 done');
    expect(title().textContent).toContain('2 of 5 issues done');
  });

  it('has no "Current" on a past or an upcoming cycle, and no progress on one with nothing to do', () => {
    open(3);
    expect(title().textContent).not.toContain('Current');
    expect(title().textContent).not.toContain('issues done');
    expect(title().textContent).toContain('Cycle 3');
    cleanup();
    open(1);
    expect(title().textContent).not.toContain('Current');
    expect(title().textContent).toContain('1 of 1 issue done');
  });

  it('shows a cycle by its name when it has one', () => {
    const cycle = cyclePagesRows.cycle.map((row) => (row.id === CURRENT ? { ...row, name: 'Launch sprint' } : row));
    open(2, { store: cyclePagesStore({ cycle }) });
    expect(title().textContent).toContain('Launch sprint');
    expect(title().textContent).not.toContain('Cycle 2');
  });
});

describe('CycleView list', () => {
  it('lists the issues of the cycle across the team’s projects, each with its own ID, and no other cycle’s', async () => {
    const user = open(2);
    await showAll(user);
    // Ben can't see the private Ops project; Last sprint's work is in Cycle 1.
    // (A jsdom window draws a handful of rows, so the Canceled issue of the archived project is checked by its group.)
    expect(rowTitles().sort()).toEqual(['Fix the login', 'Pick a font', 'Plan the quarter', 'Rotate keys']);
    expect(screen.getByRole('button', { name: 'Canceled 1 issue' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Done 1 issue' })).toBeTruthy();
    const row = screen.getByRole('link', { name: 'Rotate keys' }).closest('[data-issue-id]') as HTMLElement;
    expect(within(row).getByText('SEC-1')).toBeTruthy();
  });

  it('shows an owner the issue in the private project too', async () => {
    const user = open(2, { userId: ANA });
    await showAll(user);
    expect(rowTitles()).toContain('Restore the backup');
  });

  it('lists another cycle of the same team on its own', async () => {
    const user = open(1);
    await showAll(user);
    expect(rowTitles()).toEqual(['Last sprint’s work']);
  });

  it('opens Create issue in the team’s Triage project and in this cycle, from the toolbar and a group’s "+"', async () => {
    const user = open(2);
    await user.click(screen.getByRole('banner').querySelector('button[aria-label="Create issue"]') as HTMLElement);
    expect(createIssue.open).toHaveBeenLastCalledWith(expect.objectContaining({ cycleId: CURRENT }));
    await user.click(screen.getByRole('button', { name: 'Create Backlog issue' }));
    expect(createIssue.open).toHaveBeenLastCalledWith({
      projectId: sidebarRows.team[0]?.default_project_id,
      cycleId: CURRENT,
      status: 'backlog',
    });
  });

  it('does not put the new issue in a cycle that is over', async () => {
    const user = open(1);
    await user.click(screen.getByRole('banner').querySelector('button[aria-label="Create issue"]') as HTMLElement);
    expect(createIssue.open).toHaveBeenLastCalledWith({ projectId: sidebarRows.team[0]?.default_project_id });
  });

  it('says there are no issues in a cycle with none, and offers Create issue there', async () => {
    const user = open(3);
    const main = within(screen.getByRole('main'));
    expect(main.getByText('No issues in this cycle yet.')).toBeTruthy();
    await user.click(main.getByRole('button', { name: 'Create issue' }));
    expect(createIssue.open).toHaveBeenLastCalledWith(expect.objectContaining({ cycleId: UPCOMING }));
  });
});

describe('CycleView board', () => {
  const choose = (user: ReturnType<typeof userEvent.setup>, name: 'List' | 'Board') =>
    user.click(screen.getByRole('radio', { name }));

  it('opens from the switch with the six status columns holding the cycle’s cards, and is remembered per team', async () => {
    const user = open(2);
    expect(columns()).toHaveLength(0);
    await choose(user, 'Board');
    expect(columns()).toHaveLength(6);
    const card = (name: string) => screen.getByRole('link', { name });
    expect(within(card('Rotate keys').closest('[data-issue-id]') as HTMLElement).getByText('SEC-1')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Restore the backup' })).toBeNull();
    expect(window.localStorage.getItem(`thrustq:project-layout:cycle:${TEAM}`)).toBe('board');
    cleanup();
    open(1);
    expect(columns()).toHaveLength(6);
    expect(screen.getByRole('link', { name: 'Last sprint’s work' })).toBeTruthy();
  });

  it('puts a column’s "+" in this cycle too', async () => {
    window.localStorage.setItem(`thrustq:project-layout:cycle:${TEAM}`, 'board');
    const user = open(2);
    await user.click(screen.getByRole('button', { name: 'Create Todo issue' }));
    expect(createIssue.open).toHaveBeenLastCalledWith({
      projectId: sidebarRows.team[0]?.default_project_id,
      cycleId: CURRENT,
      status: 'todo',
    });
  });

  it('moves the selection over the cards with the keyboard and opens the filter panel', async () => {
    window.localStorage.setItem(`thrustq:project-layout:cycle:${TEAM}`, 'board');
    const user = open(2);
    await user.keyboard('{ArrowDown}');
    expect(document.querySelector('[data-selected]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: /^Filter/ }));
    expect(screen.getByRole('complementary', { name: 'Filters' })).toBeTruthy();
  });
});

describe('CycleView filters', () => {
  it('filters the cycle’s issues', async () => {
    window.history.replaceState(null, '', '/acme/team/cycle?status=done');
    const user = open(2);
    await showAll(user);
    expect(rowTitles()).toEqual(['Plan the quarter']);
  });

  it('offers the date, creator and project filters of a team’s list, and no Cycle filter (the page is one cycle)', async () => {
    const user = open(2);
    await user.click(screen.getByRole('button', { name: /^Filter/ }));
    const names = within(screen.getByRole('complementary', { name: 'Filters' }))
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(names).toEqual([
      'Status',
      'Priority',
      'Label',
      'Assignee',
      'Creator',
      'Project',
      'Due date',
      'Created',
      'Updated',
      'Relation',
      'Subscriber',
      'Content',
      'Completed',
    ]);
  });

  it('filters by the date of the issues too, and ignores a cycle filter in the address', async () => {
    window.history.replaceState(null, '', '/acme/team/cycle?f=due_date:empty&f=cycle:in:current');
    const user = open(2);
    await showAll(user);
    // The cycle condition is not on this page (every issue in it is in the one cycle), so only the date one applies.
    expect(rowTitles().length).toBeGreaterThan(0);
    expect(within(screen.getByRole('list', { name: 'Filters' })).getAllByRole('listitem')).toHaveLength(1);
    expect(within(screen.getByRole('list', { name: 'Filters' })).getByText('No due date')).toBeTruthy();
  });

  it('says no issue matches, with a way out, when the filters hide them all', () => {
    window.history.replaceState(null, '', '/acme/team/cycle?status=canceled&priority=urgent');
    open(2);
    expect(within(screen.getByRole('main')).getByText('No issues match these filters.')).toBeTruthy();
  });
});

describe('a cycle the person can’t open', () => {
  it('is Not found for a number the team has no cycle for', () => {
    open(9);
    expect(screen.getByText('Not found')).toBeTruthy();
  });

  it('is Not found for a team the person is not in, and for one that does not exist', () => {
    open(2, { userId: CAL });
    expect(screen.getByText('Not found')).toBeTruthy();
    cleanup();
    open(2, { teamId: OTHER_TEAM });
    expect(screen.getByText('Not found')).toBeTruthy();
    cleanup();
    open(2, { teamId: id('ff') });
    expect(screen.getByText('Not found')).toBeTruthy();
  });

  it('waits, instead of saying Not found, until the copy has had its first pull', () => {
    open(9, { status: { ...pulled, hasCopy: false } });
    expect(screen.queryByText('Not found')).toBeNull();
    expect(screen.getByRole('main').querySelector('[aria-busy]')).not.toBeNull();
  });

  it('stays readable after the team turns cycles off (P3)', () => {
    const team = sidebarRows.team.map((row) => (row.id === TEAM ? { ...row, cycles_enabled: false } : row));
    open(2, { store: cyclePagesStore({ team }) });
    expect(title().textContent).toContain('Cycle 2');
    expect(rowTitles()).toContain('Fix the login');
    // The sidebar has no "Cycles" then, so the header's link to the past ones stays at every width (#589).
    expect(within(title()).getByRole('link', { name: 'Cycles' }).className).not.toContain('hidden');
  });
});
