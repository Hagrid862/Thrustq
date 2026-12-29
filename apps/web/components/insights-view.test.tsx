// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFilters } from '../lib/filters/model';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { DEFAULT_CHARTS, legacyKey } from '../lib/insights/dashboard';
import { parseInsight } from '../lib/insights/model';
import { selectInsight } from '../lib/insights/select';
import { id, rows } from '../lib/local-db/testing';
import { LOGIN, listRows, listStore } from '../lib/store/list-fixture';
import { Query } from '../lib/store/query';
import { ANA, BEN, OTHER_TEAM, sidebarRows, TEAM } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { barsOf } from './insight-chart';
import { InsightsPageView } from './insights-page-view';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

const labelRows = {
  workspace_id: id('1'),
  color: 'red' as const,
  description: '',
  parent_id: null,
  is_group: false,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};

const owner = { userId: BEN, workspaceId: sidebarRows.workspace[0]?.id as string };

let engine = fakeEngine(pulled);
/** The mutations sent, without their new ids. */
const sent = () =>
  (engine.mutate.mock.calls as unknown as [string, Record<string, unknown>][]).map(([name, args]) => [name, args]);

function open(page: 'insights' | 'dashboard' = 'insights', search = '', store = listStore()) {
  window.history.replaceState(null, '', `/acme/insights${page === 'dashboard' ? `?view=dashboard${search}` : search}`);
  render(
    <ListProviders store={store} userId={BEN} engine={engine}>
      <InsightsPageView workspace="acme" />
    </ListProviders>,
  );
  return userEvent.setup();
}

const choose = async (user: ReturnType<typeof userEvent.setup>, label: string, option: string) => {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
  // The closing menu takes the pointer for a moment longer.
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
};
const chosen = (label: string) => screen.getByRole('combobox', { name: label }).textContent;
/** The rows of the table Lurt's chart holds its values in, for a screen reader. */
const bars = (title: string | RegExp) =>
  within(screen.getByRole('table', { name: title }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...(row as HTMLTableRowElement).cells].map((cell) => cell.textContent).join(' '));
/** The table of "Show numbers". */
const numbers = async () => within(await screen.findByRole('table', { name: /, numbers$/ }));

beforeEach(() => {
  window.localStorage.clear();
  engine = fakeEngine(pulled);
  resetCollapsedForTests();
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('the Insights page', () => {
  it('counts by status, and writes each choice to the address', async () => {
    const user = open();
    expect(screen.getByRole('heading', { name: 'Issue count by status' })).toBeTruthy();
    expect(bars('Issue count by status')).toEqual(['Backlog 1', 'Todo 3', 'In Progress 1']);

    await choose(user, 'Slice by', 'Assignee');
    await choose(user, 'Segment by', 'Status');
    expect(window.location.search).toBe('?slice=assignee&segment=status');
    // Ben: three issues, none in Backlog, two Todo, one In Progress.
    expect(bars('Issue count by assignee and status')).toEqual(['Ben – 2 1', 'Ana – 1 –', 'Unassigned 1 – –']);
    expect(within(screen.getByRole('list', { name: 'Legend' })).getAllByRole('listitem')).toHaveLength(3);
    // The table is built when it is asked for.
    expect(screen.queryByRole('table', { name: /, numbers$/ })).toBeNull();
    await user.click(screen.getByText('Show numbers'));
    const ben = (await numbers()).getByRole('rowheader', { name: 'Ben' }).closest('tr');
    expect([...(ben?.cells ?? [])].map((cell) => cell.textContent)).toEqual(['Ben', '3', '0', '2', '1']);
  });

  it('offers only the controls a measure has', async () => {
    const user = open();
    await choose(user, 'Measure', 'Throughput');
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Slice by' })).toBeNull());
    expect(chosen('Completed in')).toContain('Last 12 weeks');
    await choose(user, 'Measure', 'Burn-up');
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Segment by' })).toBeNull());
    expect(screen.getByRole('slider', { name: 'Burn-up chart, day by day' })).toBeTruthy();
    await choose(user, 'Measure', 'Issue count');
    expect(chosen('Created in')).toContain('All time');
    expect(window.location.search).toBe('');
  });

  it('draws throughput as columns and medians as bars under each slice', async () => {
    // LOGIN was made as Done, so it was finished the day it was made and was never started.
    const done = listStore({
      issue: listRows.issue.map((issue) => (issue.title === 'Fix the login' ? { ...issue, status: 'done' } : issue)),
    });
    const user = open('insights', '?measure=throughput&range=all&segment=project', done);
    expect(bars(/^Throughput by/)).toEqual(['Dec 2026 1']);

    await choose(user, 'Measure', 'Lead time');
    await choose(user, 'Slice by', 'Assignee');
    expect(bars(/^Lead time by/)).toEqual(['Ben 0 min', 'Ben · Web · Triage 0 min']);
    expect(screen.getByText('75th percentile')).toBeTruthy();

    await choose(user, 'Measure', 'Cycle time');
    expect(screen.getByText('No issues to show.')).toBeTruthy();
    expect(screen.getByText('1 finished issue was never started and left out.')).toBeTruthy();
  });

  it('draws a bar segmented by label as long as the issues in it, not as its labels', () => {
    const label = (n: number) => ({ ...labelRows, id: id(`f${n}`), name: `label ${n}` });
    const labelled = listStore({
      label: [label(1), label(2), label(3)],
      issue_label: [1, 2, 3].map((n) => ({ ...rows.issueLabel(id(`fa${n}`), LOGIN), label_id: id(`f${n}`) })),
    });
    const query = new Query(labelled);
    const result = selectInsight(
      query,
      BEN,
      parseInsight(new URLSearchParams('slice=project&segment=label')),
      parseFilters(new URLSearchParams()),
      '2026-12-29',
    );
    if (result.kind !== 'bars') throw new Error('not bars');
    const chart = barsOf(result);
    for (const [at, datum] of chart.data.entries()) {
      const lengths = Object.values(datum.values) as number[];
      expect(lengths.reduce((total, length) => total + length, 0)).toBeCloseTo(result.rows[at]?.value as number);
    }
    // Each length is still written as the number of issues it stands for.
    const login = chart.data.find((datum) => Object.keys(datum.values).length > 1 && datum.values['s:'] !== undefined);
    const written = Object.entries(login?.values ?? {}).map(([key, length]) => [
      key,
      chart.formatValue(length as number),
    ]);
    expect(written.filter(([key]) => key !== 's:').map(([, value]) => value)).toEqual(['1', '1', '1']);
  });

  it('reads the chart and the filters of the address, and keeps both on the dashboard', async () => {
    const user = open('insights', '?slice=project&status=todo');
    expect(screen.getByRole('heading', { name: 'Issue count by project' })).toBeTruthy();
    expect(bars('Issue count by project')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Add to dashboard' }));
    // With no dashboard yet, "My dashboard" is made: the usual charts and this one.
    expect(sent()).toEqual([
      [
        'dashboard.create',
        expect.objectContaining({ name: 'My dashboard', charts: [...DEFAULT_CHARTS, 'slice=project&status=todo'] }),
      ],
    ]);
  });
});

const boards = (...list: ReturnType<typeof rows.dashboard>[]) =>
  listStore({ dashboard: list.map((row) => ({ ...row, workspace_id: owner.workspaceId })) });
const mine = () => rows.dashboard(id('d1'), { user_id: BEN, name: 'Sprint health', charts: ['status=todo'] });
const theirs = () =>
  rows.dashboard(id('d2'), {
    user_id: ANA,
    name: 'Flow',
    charts: ['measure=throughput'],
    shared_with_team_id: TEAM,
    created_at: '2026-12-02T00:00:00.000Z',
  });
const names = () => screen.queryAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
const drawn = () => screen.findByRole('button', { name: 'Dashboard menu' });
const item = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
  await user.click(await drawn());
  await user.click(await screen.findByRole('menuitem', { name: label }));
};

describe('the dashboard', () => {
  it('shows the four usual charts to a person with none, and makes it when one is taken off', async () => {
    const user = open('dashboard');
    await drawn();
    expect(names()).toEqual([
      'Issue count by status',
      'Throughput by time, last 12 weeks',
      'Cycle time by project, last 12 weeks',
      'Burn-up, last 12 weeks',
    ]);
    expect(sent()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Remove Issue count by status from the dashboard' }));
    expect(sent()).toEqual([
      ['dashboard.create', expect.objectContaining({ name: 'My dashboard', charts: DEFAULT_CHARTS.slice(1) })],
    ]);
  });

  it('shows the charts of a synced dashboard, and takes one off', async () => {
    const user = open('dashboard', '', boards(mine()));
    await drawn();
    expect(names()).toEqual(['Issue count by status, filtered']);
    await user.click(screen.getByRole('button', { name: /^Remove Issue count by status/ }));
    expect(sent()).toEqual([['dashboard.remove_chart', { dashboard_id: id('d1'), chart: 'status=todo' }]]);
  });

  it('tells apart two charts that differ in their filters', async () => {
    open('dashboard', '', boards({ ...mine(), charts: ['status=todo', 'status=backlog'] }));
    await drawn();
    expect(names()).toEqual(['Issue count by status, filtered', 'Issue count by status, filtered (2)']);
  });

  it('can be emptied and filled again', async () => {
    const user = open('dashboard', '', boards({ ...mine(), charts: [] }));
    await user.click(await screen.findByRole('button', { name: 'Add the usual charts' }));
    await waitFor(() => expect(sent()).toHaveLength(4));
    expect(sent()[0]).toEqual(['dashboard.add_chart', { dashboard_id: id('d1'), chart: '' }]);
  });

  it('switches to a dashboard a teammate shared, which can only be read', async () => {
    const user = open('dashboard', '', boards(mine(), theirs()));
    await drawn();
    await choose(user, 'Dashboard', 'Flow (Web)');
    expect(window.location.search).toBe(`?view=dashboard&d=${id('d2')}`);
    expect(names()).toEqual(['Throughput by time, last 12 weeks']);
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.getByText('Shared with Web by Ana. Only its creator can change it.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Dashboard menu' }));
    expect((await screen.findAllByRole('menuitem')).map((entry) => entry.textContent)).toEqual(['New dashboard']);
  });

  it('is shared with a team after a confirmation', async () => {
    const user = open('dashboard', '', boards(mine()));
    await item(user, 'Share with Web');
    await user.click(await screen.findByRole('button', { name: 'Share with team' }));
    expect(sent()).toEqual([['dashboard.set_sharing', { dashboard_id: id('d1'), team_id: TEAM }]]);
  });

  it('stops being shared, and is deleted, after a confirmation each', async () => {
    const user = open('dashboard', '', boards({ ...mine(), shared_with_team_id: TEAM }));
    await item(user, 'Stop sharing');
    await user.click(await screen.findByRole('button', { name: 'Stop sharing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await item(user, 'Delete dashboard');
    await user.click(await screen.findByRole('button', { name: 'Delete dashboard' }));
    expect(sent()).toEqual([
      ['dashboard.set_sharing', { dashboard_id: id('d1'), team_id: null }],
      ['dashboard.delete', { dashboard_id: id('d1') }],
    ]);
  });

  it('can still be unshared by a creator who is no longer in the team', async () => {
    // Ben is not in Apps, and still sees it, as with a public team.
    const user = open('dashboard', '', boards({ ...mine(), shared_with_team_id: OTHER_TEAM }));
    await drawn();
    expect(screen.getByText(/^Shared with Apps\./)).toBeTruthy();
    await item(user, 'Stop sharing');
    await user.click(await screen.findByRole('button', { name: 'Stop sharing' }));
    expect(sent()).toEqual([['dashboard.set_sharing', { dashboard_id: id('d1'), team_id: null }]]);
  });

  it('is named when made, and renamed', async () => {
    const user = open('dashboard', '', boards(mine()));
    await item(user, 'New dashboard');
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), 'Bugs{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await item(user, 'Rename');
    const field = await screen.findByRole('textbox', { name: 'Name' });
    await user.clear(field);
    await user.type(field, 'Team health{Enter}');
    expect(sent()).toEqual([
      ['dashboard.create', expect.objectContaining({ name: 'Bugs', charts: [] })],
      ['dashboard.rename', { dashboard_id: id('d1'), name: 'Team health' }],
    ]);
  });

  it('turns the list this browser kept into a dashboard, once', async () => {
    window.localStorage.setItem(legacyKey(owner), '["slice=project"]');
    open('dashboard', '', boards(mine()));
    await drawn();
    await waitFor(() => expect(window.localStorage.getItem(legacyKey(owner))).toBeNull());
    expect(sent()).toEqual([
      ['dashboard.create', expect.objectContaining({ name: 'Dashboard from this browser', charts: ['slice=project'] })],
    ]);
  });

  it('asks which dashboard a chart goes to when there are several', async () => {
    const second = rows.dashboard(id('d3'), { user_id: BEN, name: 'Bugs', created_at: '2026-12-03T00:00:00.000Z' });
    const user = open('insights', '?slice=project', boards(mine(), second));
    await user.click(screen.getByRole('button', { name: 'Add to dashboard' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Bugs' }));
    expect(sent()).toEqual([['dashboard.add_chart', { dashboard_id: id('d3'), chart: 'slice=project' }]]);
  });
});

describe('the issues behind a chart (#777)', () => {
  const dialog = async () => within(await screen.findByRole('dialog'));
  const issuesIn = async () =>
    within((await dialog()).getByRole('list', { name: 'Issues' }))
      .getAllByRole('link')
      .map((link) => link.textContent);

  it('opens them from a bar, and closes again', async () => {
    const user = open();
    screen.getByRole('slider', { name: 'Issue count by status' }).focus();
    // Focus reads the first bar, Backlog; the arrow goes on to Todo.
    await user.keyboard('{ArrowDown}{Enter}');
    expect((await dialog()).getByRole('heading', { name: 'Todo' })).toBeTruthy();
    expect(await issuesIn()).toHaveLength(3);
    await user.click((await dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('has a button on each name, and the value at the end of the bar', async () => {
    const user = open('insights', '?slice=assignee&segment=status');
    const lines = within(screen.getByRole('list', { name: 'Bars' })).getAllByRole('listitem');
    expect(lines.map((line) => line.textContent)).toEqual(['3', '1', '1']);
    await user.click(screen.getByRole('button', { name: 'Show the issues of Ben' }));
    expect((await dialog()).getByRole('heading', { name: 'Ben' })).toBeTruthy();
    expect(await issuesIn()).toHaveLength(3);
  });

  it('opens a whole column from the numbers', async () => {
    const issue = listRows.issue.map((each) => ({ ...each, status: 'done' as const }));
    const user = open('insights', '?measure=throughput&range=all', listStore({ issue }));
    await user.click(screen.getByText('Show numbers'));
    await user.click((await numbers()).getByRole('button', { name: /^Show the issues of Dec 2026/ }));
    expect((await dialog()).getByRole('heading', { name: 'Dec 2026' })).toBeTruthy();
  });

  it('opens one segment from the numbers', async () => {
    const user = open('insights', '?slice=assignee&segment=status');
    await user.click(screen.getByText('Show numbers'));
    const ben = (await numbers()).getByRole('rowheader', { name: 'Ben' }).closest('tr') as HTMLTableRowElement;
    await user.click(within(ben).getByRole('button', { name: '1' }));
    expect((await dialog()).getByRole('heading', { name: 'Ben · In Progress' })).toBeTruthy();
    expect(await issuesIn()).toHaveLength(1);
  });

  it('draws issue age as a scatter plot whose issues the keyboard walks', async () => {
    const user = open('insights', '?measure=age');
    await choose(user, 'Chart', 'Scatter plot');
    expect(window.location.search).toBe('?measure=age&chart=scatter');
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Slice by' })).toBeNull());
    const plot = await screen.findByRole('slider', { name: 'Scatter plot, issue by issue' });
    plot.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(Number(plot.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /^[A-Z]+-\d/ })).toBeTruthy();
  });

  it('holds a clicked dot, so the pointer can go to its link', async () => {
    // Made a month apart, so each dot has a place of its own.
    const issue = listRows.issue.map((each, n) => ({ ...each, created_at: `2026-0${(n % 9) + 1}-01T09:00:00.000Z` }));
    const user = open('insights', '?measure=age&chart=scatter', listStore({ issue }));
    const plot = await screen.findByRole('slider', { name: 'Scatter plot, issue by issue' });
    vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      bottom: 100,
      width: 100,
      height: 100,
    } as DOMRect);
    const now = () => plot.getAttribute('aria-valuenow');
    // The oldest is in the top left corner, the latest in the bottom right one.
    const oldest = { target: plot, coords: { clientX: 0, clientY: 0 } };
    const newest = { target: plot, coords: { clientX: 100, clientY: 100 } };
    const click = { keys: '[MouseLeft]', target: plot };
    await user.pointer([oldest, click]);
    const held = now();
    await user.pointer(newest);
    expect(now()).toBe(held);
    // A second click on the held dot lets it go.
    await user.pointer([oldest, click]);
    await user.pointer(newest);
    expect(now()).not.toBe(held);
  });

  it('asks which status for time in status', async () => {
    const user = open('insights', '?measure=status_time');
    await choose(user, 'Status', 'Todo');
    expect(window.location.search).toBe('?measure=status_time&in=todo');
    expect(screen.getByRole('heading', { name: 'Time in Todo by status, last 12 weeks' })).toBeTruthy();
  });
});
