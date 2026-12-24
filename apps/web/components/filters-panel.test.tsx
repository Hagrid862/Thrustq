// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { id, rows, TEAM } from '../lib/local-db/testing';
import { BUG, issueRows } from '../lib/store/issue-fixture';
import { LOGIN, listStore } from '../lib/store/list-fixture';
import { ANA, BEN, OTHER_TEAM } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { MyIssuesView } from './my-issues-view';
import { ProjectView } from './project-view';
import { TeamView } from './team-view';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

/** Ben's Login issue carries the Bug label, so a label filter has something to find. */
const store = () =>
  listStore({ label: issueRows.label, issue_label: [{ ...rows.issueLabel(id('f2'), LOGIN), label_id: BUG }] });

function open(view: 'team' | 'project' | 'mine', { userId = BEN, teamId = TEAM } = {}) {
  render(
    <ListProviders store={store()} userId={userId} engine={fakeEngine(pulled)}>
      {view === 'team' ? (
        <TeamView workspace="acme" teamId={teamId} />
      ) : view === 'project' ? (
        <ProjectView workspace="acme" prefix="WEB" />
      ) : (
        <MyIssuesView workspace="acme" />
      )}
    </ListProviders>,
  );
  return userEvent.setup();
}

const toggle = () => within(screen.getByRole('banner')).getByRole('button', { name: /^Filter/ });
// The bar: the list of chips and what sits beside it, "+n" and "+ Filter".
const bar = () => within(screen.getByRole('list', { name: 'Filters' }).parentElement as HTMLElement);
const panel = () => screen.getByRole('complementary', { name: 'Filters' });
const header = (name: string) => within(panel()).getByRole('button', { name });
const rowTitles = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('link')
    .map((link) => link.textContent);

beforeEach(() => {
  window.history.replaceState(null, '', '/acme/team');
  window.localStorage.clear();
  resetCollapsedForTests();
  resetAnnouncements();
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('the filters panel beside the list', () => {
  it('is closed until the Filter toggle opens it, and the toggle follows it', async () => {
    const user = open('team');
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    await user.click(toggle());
    expect(panel()).toBeTruthy();
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    await user.click(toggle());
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
  });

  it('has every section on a team’s list, Status and Label open, the rest collapsed', async () => {
    const user = open('team');
    await user.click(toggle());
    const names = within(panel())
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(names).toEqual([
      'Status',
      'Priority',
      'Label',
      'Assignee',
      'Creator',
      'Project',
      'Cycle',
      'Due date',
      'Created',
      'Updated',
      // Milestone and Parent are left out while there is nothing to choose.
      'Relation',
      'Subscriber',
      'Content',
      'Completed',
    ]);
    expect(header('Status').getAttribute('aria-expanded')).toBe('true');
    expect(header('Label').getAttribute('aria-expanded')).toBe('true');
    expect(header('Priority').getAttribute('aria-expanded')).toBe('false');
    expect(header('Assignee').getAttribute('aria-expanded')).toBe('false');
    expect(header('Project').getAttribute('aria-expanded')).toBe('false');
    for (const name of ['Creator', 'Cycle', 'Due date', 'Created', 'Updated', 'Relation']) {
      expect(header(name).getAttribute('aria-expanded'), name).toBe('false');
    }
  });

  // Its radios are `sr-only`, absolute: from outside an unpositioned scroll box they stretch the document (#589).
  it('scrolls its sections in a positioned box', async () => {
    const user = open('team');
    await user.click(toggle());
    const box = panel().querySelector('.overflow-y-auto') as HTMLElement;
    expect(box.classList.contains('relative')).toBe(true);
  });

  it('moves focus to the first section header when it opens', async () => {
    const user = open('team');
    await user.click(toggle());
    expect(document.activeElement).toBe(header('Status'));
  });

  it('lists the statuses in workflow order, and every label of the workspace', async () => {
    const user = open('team');
    await user.click(toggle());
    const status = within(screen.getByRole('group', { name: 'Status' }));
    expect(status.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)).toEqual([
      'Backlog',
      'Todo',
      'In Progress',
      'In Review',
      'Done',
      'Canceled',
      'Duplicate',
    ]);
    const label = within(screen.getByRole('group', { name: 'Label' }));
    expect(label.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)).toEqual([
      'No label',
      'Bug',
      'Docs',
      'Feature',
    ]);
  });

  it('applies a value at once: the address, the list, the chip and the toggle’s count, with the panel still open', async () => {
    const user = open('team');
    await user.click(toggle());
    expect(rowTitles()).toHaveLength(5);
    await user.click(within(panel()).getByRole('checkbox', { name: 'Todo' }));
    expect(window.location.search).toBe('?status=todo');
    expect(rowTitles().sort()).toEqual(['Plan the quarter', 'Rotate keys', 'Wind it down']);
    expect(bar().getByRole('button', { name: 'Status: Todo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filter, 1 selected' }).getAttribute('aria-pressed')).toBe('true');
    expect(panel()).toBeTruthy();
    // Unchecking removes it again.
    await user.click(within(panel()).getByRole('checkbox', { name: 'Todo' }));
    expect(window.location.search).toBe('');
    expect(rowTitles()).toHaveLength(5);
  });

  it('combines fields with AND and values within a field with OR', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(within(panel()).getByRole('checkbox', { name: 'Todo' }));
    await user.click(within(panel()).getByRole('checkbox', { name: 'In Progress' }));
    expect(rowTitles().sort()).toEqual(['Fix the login', 'Plan the quarter', 'Rotate keys', 'Wind it down']);
    await user.click(within(panel()).getByRole('checkbox', { name: 'Bug' }));
    expect(rowTitles()).toEqual(['Fix the login']);
  });

  it('counts the selected values on a collapsed section’s header', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(within(panel()).getByRole('checkbox', { name: 'Todo' }));
    await user.click(within(panel()).getByRole('checkbox', { name: 'Done' }));
    await user.click(header('Status'));
    expect(header('Status, 2 selected').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('group', { name: 'Status' })).toBeNull();
    expect(decodeURIComponent(window.location.search)).toBe('?status=todo,done');
  });

  it('remembers collapsed sections in this browser, across closing and a new page', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(header('Status'));
    await user.click(header('Priority'));
    await user.click(toggle());
    await user.click(toggle());
    expect(header('Status').getAttribute('aria-expanded')).toBe('false');
    expect(header('Priority').getAttribute('aria-expanded')).toBe('true');
    expect(window.localStorage.getItem('thrustq:filter-sections')).toBe(
      '{"collapsed":["status","assignee","creator","project","cycle","due_date","created","updated","team","milestone","parent","relation","team_status","estimate","subscriber","content","completed","sla"]}',
    );
    // A new page load reads it from storage.
    cleanup();
    resetCollapsedForTests();
    const again = open('team');
    await again.click(toggle());
    expect(header('Status').getAttribute('aria-expanded')).toBe('false');
    expect(header('Priority').getAttribute('aria-expanded')).toBe('true');
    expect(header('Label').getAttribute('aria-expanded')).toBe('true');
  });

  it('offers No assignee and the people who can see the team’s projects', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(header('Assignee'));
    const group = within(screen.getByRole('group', { name: 'Assignee' }));
    expect(group.getAllByRole('checkbox')[0]).toBe(group.getByRole('checkbox', { name: 'No assignee' }));
    expect(group.getByRole('checkbox', { name: 'Ben' })).toBeTruthy();
    expect(group.getByRole('checkbox', { name: 'Ana' })).toBeTruthy();
    await user.click(group.getByRole('checkbox', { name: 'No assignee' }));
    expect(window.location.search).toBe('?assignee=none');
    expect(rowTitles()).toEqual(['Pick a font']);
  });

  it('closes with Esc and returns focus to the Filter toggle', async () => {
    const user = open('team');
    await user.click(toggle());
    expect(document.activeElement).toBe(header('Status'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it('reaches every header and open option with Tab, in order', async () => {
    const user = open('team');
    await user.click(toggle());
    expect(document.activeElement).toBe(header('Status'));
    const order: string[] = [];
    for (let i = 0; i < 10; i++) {
      await user.tab();
      const el = document.activeElement as HTMLElement;
      order.push(el.textContent || (el as HTMLInputElement).labels?.[0]?.textContent || '');
    }
    // Each open section starts with its "is" / "is not" switch, which is one stop (the arrow keys move inside it).
    expect(order).toEqual([
      'is',
      'Backlog',
      'Todo',
      'In Progress',
      'In Review',
      'Done',
      'Canceled',
      'Duplicate',
      'Priority',
      'Label',
    ]);
  });

  it('clears every filter with "Clear filters", which shows only while one is set', async () => {
    const user = open('team');
    await user.click(toggle());
    expect(within(panel()).queryByRole('button', { name: 'Clear filters' })).toBeNull();
    await user.click(within(panel()).getByRole('checkbox', { name: 'Todo' }));
    await user.click(within(panel()).getByRole('button', { name: 'Clear filters' }));
    expect(window.location.search).toBe('');
    expect(within(panel()).queryByRole('button', { name: 'Clear filters' })).toBeNull();
    expect(rowTitles()).toHaveLength(5);
  });

  it('keeps focus in the panel after "Clear filters", whose button goes away', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(within(panel()).getByRole('checkbox', { name: 'Todo' }));
    within(panel()).getByRole('button', { name: 'Clear filters' }).focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(header('Status'));
  });

  it('opens from a chip’s text and from "+ Filter", and stays open on a second click', async () => {
    window.history.replaceState(null, '', '/acme/team?status=todo');
    const user = open('team');
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
    await user.click(bar().getByText('Todo'));
    expect(within(panel()).getByRole('checkbox', { name: 'Todo' })).toHaveProperty('checked', true);
    // A chip while it is open leaves it open; the toggle closes it; "+ Filter" opens it again.
    await user.click(bar().getByText('Todo'));
    expect(panel()).toBeTruthy();
    await user.click(toggle());
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
    await user.click(bar().getByRole('button', { name: 'Filter' }));
    expect(panel()).toBeTruthy();
  });

  it('lists a selected value this copy does not know as "Unknown", so it can be unchecked', async () => {
    const gone = id('9ff');
    window.history.replaceState(null, '', `/acme/team?label=${gone}`);
    const user = open('team');
    await user.click(toggle());
    const box = within(screen.getByRole('group', { name: 'Label' })).getByRole('checkbox', { name: 'Unknown' });
    expect((box as HTMLInputElement).checked).toBe(true);
    await user.click(box);
    expect(window.location.search).toBe('');
  });
});

describe('the sections of #433', () => {
  const rows = (name: string) =>
    within(screen.getByRole('group', { name }))
      .getAllByRole('checkbox')
      .map((box) => box.closest('label')?.textContent);

  it('list their values: no due date, overdue and this week; the windows; no cycle, current and upcoming', async () => {
    const user = open('team');
    await user.click(toggle());
    for (const name of ['Cycle', 'Due date', 'Created', 'Updated']) await user.click(header(name));
    expect(rows('Due date')).toEqual(['No due date', 'Overdue', 'Due this week']);
    expect(rows('Created')).toEqual(['Last 24 hours', 'Last 7 days', 'Last 30 days']);
    expect(rows('Updated')).toEqual(['Last 24 hours', 'Last 7 days', 'Last 30 days']);
    expect(rows('Cycle')).toEqual(['No cycle', 'Current', 'Upcoming']);
  });

  it('applies a due date at once: the address, a chip and the toggle’s count', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(header('Due date'));
    await user.click(within(panel()).getByRole('checkbox', { name: 'Overdue' }));
    expect(window.location.search).toBe('?f=due_date%3Ain%3Aoverdue');
    expect(bar().getByText('Due date')).toBeTruthy();
    expect(bar().getByText('Overdue')).toBeTruthy();
    // No issue of the fixture has a due date, so none is overdue.
    expect(rowTitles()).toEqual([]);
    await user.click(within(panel()).getByRole('checkbox', { name: 'No due date' }));
    expect(window.location.search).toBe('?f=due_date%3Aempty');
    expect(rowTitles()).toHaveLength(5);
    expect((within(panel()).getByRole('checkbox', { name: 'Overdue' }) as HTMLInputElement).checked).toBe(false);
  });

  it('takes one window of Created: the next replaces the one before, and "is not" means older', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(header('Created'));
    await user.click(within(panel()).getByRole('checkbox', { name: 'Last 7 days' }));
    await user.click(within(panel()).getByRole('checkbox', { name: 'Last 24 hours' }));
    expect(window.location.search).toBe('?f=created%3Ain%3Alast_24h');
    expect((within(panel()).getByRole('checkbox', { name: 'Last 7 days' }) as HTMLInputElement).checked).toBe(false);
    expect((within(panel()).getByRole('checkbox', { name: 'Last 24 hours' }) as HTMLInputElement).checked).toBe(true);
    expect(getAnnouncements().map((line) => line.text)).toContain('Last 24 hours selected, Last 7 days cleared');
  });

  it('names the cycles of the team, newest first, after the keywords', async () => {
    window.history.replaceState(null, '', '/acme/team');
    const { cyclePagesStore } = await import('../lib/store/cycle-pages-fixture');
    cleanup();
    render(
      <ListProviders store={cyclePagesStore()} userId={BEN} engine={fakeEngine(pulled)}>
        <TeamView workspace="acme" teamId={TEAM} />
      </ListProviders>,
    );
    const user = userEvent.setup();
    await user.click(toggle());
    await user.click(header('Cycle'));
    expect(rows('Cycle')).toEqual(['No cycle', 'Current', 'Upcoming', 'Cycle 3', 'Cycle 2', 'Cycle 1']);
    await user.click(within(panel()).getByRole('checkbox', { name: 'Cycle 2' }));
    expect(bar().getByText('Cycle 2')).toBeTruthy();
    // "No cycle" stands alone: it takes the cycle off.
    await user.click(within(panel()).getByRole('checkbox', { name: 'No cycle' }));
    expect((within(panel()).getByRole('checkbox', { name: 'Cycle 2' }) as HTMLInputElement).checked).toBe(false);
    expect(window.location.search).toBe('?f=cycle%3Aempty');
  });

  it('has the Creator section with the people who can see the issues, and My issues keeps Cycle (no cycle list: it spans teams)', async () => {
    const user = open('mine');
    await user.click(toggle());
    await user.click(header('Cycle'));
    expect(rows('Cycle')).toEqual(['No cycle', 'Current', 'Upcoming']);
    await user.click(header('Creator'));
    expect(rows('Creator').length).toBeGreaterThan(0);
  });
});

describe('which sections a page has', () => {
  it('a project’s list has no Project section (every issue is in it)', async () => {
    const user = open('project');
    await user.click(toggle());
    expect(within(panel()).queryByRole('button', { name: 'Project' })).toBeNull();
    expect(within(panel()).getAllByRole('heading', { level: 3 })).toHaveLength(13);
  });

  it('a team with one project has no Project section either', async () => {
    const user = open('team', { userId: ANA, teamId: OTHER_TEAM });
    await user.click(toggle());
    expect(within(panel()).queryByRole('button', { name: 'Project' })).toBeNull();
    expect(within(panel()).getByRole('button', { name: 'Status' })).toBeTruthy();
  });

  it('My issues has no Assignee section, and a Project section as it spans projects', async () => {
    const user = open('mine');
    await user.click(toggle());
    const names = within(panel())
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(names).toEqual([
      'Status',
      'Priority',
      'Label',
      'Creator',
      'Project',
      'Cycle',
      'Due date',
      'Created',
      'Updated',
      'Relation',
      'Subscriber',
      'Content',
      'Completed',
    ]);
    await user.click(header('Project'));
    const projects = within(screen.getByRole('group', { name: 'Project' }))
      .getAllByRole('checkbox')
      .map((box) => box.closest('label')?.textContent);
    expect(projects).toEqual(['Triage', 'Security', 'Website']);
  });

  it('ignores an assignee in the address of My issues', async () => {
    window.history.replaceState(null, '', `/acme/my-issues?assignee=${ANA}`);
    open('mine');
    expect(screen.queryByRole('button', { name: /Assignee/ })).toBeNull();
    expect(toggle()).toBeTruthy();
  });
});

describe('the filters panel as an overlay', () => {
  it('is a dialog on the scrim between 768 and 1023 px, with close and "Show N issues"', async () => {
    setViewportWidth(900);
    const user = open('team');
    await user.click(toggle());
    const dialog = await screen.findByRole('dialog', { name: 'Filters' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(within(dialog).getAllByRole('heading', { level: 3 })).toHaveLength(14);
    expect(within(dialog).getByRole('button', { name: 'Close filters' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Show 5 issues' })).toBeTruthy();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Todo' }));
    expect(window.location.search).toBe('?status=todo');
    expect(within(dialog).getByRole('button', { name: 'Show 3 issues' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Show 3 issues' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The filter stays; focus goes back to where it came from.
    expect(window.location.search).toBe('?status=todo');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filter, 1 selected' }));
  });

  it('says "Show 1 issue" for one', async () => {
    setViewportWidth(900);
    const user = open('team');
    await user.click(toggle());
    const dialog = await screen.findByRole('dialog', { name: 'Filters' });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Backlog' }));
    expect(within(dialog).getByRole('button', { name: 'Show 1 issue' })).toBeTruthy();
  });

  it('closes with Esc and returns focus to the toggle', async () => {
    setViewportWidth(900);
    const user = open('team');
    await user.click(toggle());
    await screen.findByRole('dialog', { name: 'Filters' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(toggle());
  });

  it('is the same overlay on a phone', async () => {
    setViewportWidth(390);
    const user = open('team');
    await user.click(toggle());
    expect(await screen.findByRole('dialog', { name: 'Filters' })).toBeTruthy();
  });

  it('puts focus on the toggle after Esc also when opening it left focus on the body, as a tap does', async () => {
    setViewportWidth(390, 'coarse');
    const user = open('team');
    const button = toggle();
    fireEvent.click(button);
    await screen.findByRole('dialog', { name: 'Filters' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('becomes the card when the window grows past 1024 px while open', async () => {
    setViewportWidth(900);
    const user = open('team');
    await user.click(toggle());
    await screen.findByRole('dialog', { name: 'Filters' });
    setViewportWidth(1440);
    await waitFor(() => expect(screen.getByRole('complementary', { name: 'Filters' })).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
