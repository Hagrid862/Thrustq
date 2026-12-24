// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { dashboardCharts } from '../lib/insights/dashboard';
import { id, rows } from '../lib/local-db/testing';
import { LOGIN, listRows, listStore } from '../lib/store/list-fixture';
import { BEN, sidebarRows } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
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

function open(page: 'insights' | 'dashboard' = 'insights', search = '', store = listStore()) {
  window.history.replaceState(null, '', `/acme/insights${page === 'dashboard' ? '?view=dashboard' : search}`);
  render(
    <ListProviders store={store} userId={BEN} engine={fakeEngine(pulled)}>
      <InsightsPageView workspace="acme" />
    </ListProviders>,
  );
  return userEvent.setup();
}

const choose = (user: ReturnType<typeof userEvent.setup>, label: string, value: string) =>
  user.selectOptions(screen.getByRole('combobox', { name: label }), value);
const bars = () =>
  within(screen.getByRole('list', { name: 'Bars' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

beforeEach(() => {
  window.localStorage.clear();
  resetCollapsedForTests();
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('the Insights page', () => {
  it('counts by status, and writes each choice to the address', async () => {
    const user = open();
    expect(screen.getByRole('heading', { name: 'Issue count by status' })).toBeTruthy();
    expect(bars()).toEqual(['Backlog1', 'Todo3', 'In Progress1']);

    await choose(user, 'Slice by', 'assignee');
    await choose(user, 'Segment by', 'status');
    expect(window.location.search).toBe('?slice=assignee&segment=status');
    expect(bars()).toEqual(['Ben3', 'Ana1', 'Unassigned1']);
    expect(within(screen.getByRole('list', { name: 'Legend' })).getAllByRole('listitem')).toHaveLength(3);
    // The table is built when it is opened.
    expect(screen.queryByRole('table')).toBeNull();
    await user.click(screen.getByText('Show numbers'));
    // Ben: three issues, none in Backlog, two Todo, one In Progress.
    const ben = within(await screen.findByRole('table'))
      .getByRole('rowheader', { name: 'Ben' })
      .closest('tr');
    expect([...(ben?.cells ?? [])].map((cell) => cell.textContent)).toEqual(['Ben', '3', '0', '2', '1']);
  });

  it('offers only the controls a measure has', async () => {
    const user = open();
    await choose(user, 'Measure', 'throughput');
    expect(screen.queryByRole('combobox', { name: 'Slice by' })).toBeNull();
    expect((screen.getByRole('combobox', { name: 'Completed in' }) as HTMLSelectElement).value).toBe('12w');
    await choose(user, 'Measure', 'burnup');
    expect(screen.queryByRole('combobox', { name: 'Segment by' })).toBeNull();
    expect(screen.getByRole('slider', { name: 'Burn-up chart, day by day' })).toBeTruthy();
    await choose(user, 'Measure', 'count');
    expect((screen.getByRole('combobox', { name: 'Created in' }) as HTMLSelectElement).value).toBe('all');
    expect(window.location.search).toBe('');
  });

  it('draws throughput as columns and medians as bars under each slice', async () => {
    // LOGIN was made as Done, so it was finished the day it was made and was never started.
    const done = listStore({
      issue: listRows.issue.map((issue) => (issue.title === 'Fix the login' ? { ...issue, status: 'done' } : issue)),
    });
    const user = open('insights', '?measure=throughput&range=all&segment=project', done);
    const columns = within(screen.getByRole('list', { name: 'Columns' })).getAllByRole('listitem');
    expect(columns.map((column) => column.textContent)).toEqual(['Dec 2026: 1']);

    await choose(user, 'Measure', 'lead_time');
    await choose(user, 'Slice by', 'assignee');
    const slice = within(screen.getByRole('list', { name: 'Bars' })).getByRole('list', { name: 'Ben' });
    expect(
      within(slice)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Web · Triage0 min']);
    expect(screen.getByText('75th percentile')).toBeTruthy();

    await choose(user, 'Measure', 'cycle_time');
    expect(screen.getByText('No issues to show.')).toBeTruthy();
    expect(screen.getByText('1 finished issue was never started and left out.')).toBeTruthy();
  });

  it('draws a bar segmented by label as long as the issues in it, not as its labels', () => {
    const label = (n: number) => ({ ...labelRows, id: id(`f${n}`), name: `label ${n}` });
    const labelled = listStore({
      label: [label(1), label(2), label(3)],
      issue_label: [1, 2, 3].map((n) => ({ ...rows.issueLabel(id(`fa${n}`), LOGIN), label_id: id(`f${n}`) })),
    });
    open('insights', '?slice=project&segment=label', labelled);
    const widths = within(screen.getByRole('list', { name: 'Bars' }))
      .getAllByRole('listitem')
      .map((item) =>
        [...item.querySelectorAll<HTMLElement>('[data-part]')].reduce(
          (total, part) => total + Number.parseFloat(part.style.width),
          0,
        ),
      );
    const counts = bars().map((text) => Number(text?.match(/\d+$/)?.[0]));
    const top = Math.max(...counts);
    for (const [at, width] of widths.entries()) expect(width).toBeCloseTo(((counts[at] as number) / top) * 100);
  });

  it('reads the chart and the filters of the address, and keeps both on the dashboard', async () => {
    const user = open('insights', '?slice=project&status=todo');
    expect(screen.getByRole('heading', { name: 'Issue count by project' })).toBeTruthy();
    expect(bars()).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Add to dashboard' }));
    expect(dashboardCharts(owner).at(-1)).toBe('slice=project&status=todo');
  });
});

describe('the dashboard', () => {
  it('shows the four usual charts, and takes one off', async () => {
    const user = open('dashboard');
    const names = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
    expect(names()).toEqual([
      'Issue count by status',
      'Throughput by time, last 12 weeks',
      'Cycle time by project, last 12 weeks',
      'Burn-up, last 12 weeks',
    ]);
    await user.click(screen.getByRole('button', { name: 'Remove Issue count by status from the dashboard' }));
    expect(names()).toHaveLength(3);
    expect(dashboardCharts(owner)).toHaveLength(3);
  });

  it('tells apart two charts that differ in their filters', () => {
    window.localStorage.setItem(
      `thrustq:dashboard:${BEN}:${owner.workspaceId}`,
      JSON.stringify(['status=todo', 'status=backlog']),
    );
    open('dashboard');
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      'Issue count by status, filtered',
      'Issue count by status, filtered (2)',
    ]);
  });

  it('can be emptied and started again', async () => {
    window.localStorage.setItem(`thrustq:dashboard:${BEN}:${owner.workspaceId}`, '[]');
    const user = open('dashboard');
    await user.click(screen.getByRole('button', { name: 'Restore the default charts' }));
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(4);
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
    await user.click(screen.getByRole('button', { name: 'Show the issues of Todo' }));
    expect((await dialog()).getByRole('heading', { name: 'Todo' })).toBeTruthy();
    expect(await issuesIn()).toHaveLength(3);
    await user.click((await dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens one segment from the numbers', async () => {
    const user = open('insights', '?slice=assignee&segment=status');
    await user.click(screen.getByText('Show numbers'));
    const ben = within(await screen.findByRole('table'))
      .getByRole('rowheader', { name: 'Ben' })
      .closest('tr') as HTMLTableRowElement;
    await user.click(within(ben).getByRole('button', { name: '1' }));
    expect((await dialog()).getByRole('heading', { name: 'Ben · In Progress' })).toBeTruthy();
    expect(await issuesIn()).toHaveLength(1);
  });

  it('draws issue age as a scatter plot whose issues the keyboard walks', async () => {
    const user = open('insights', '?measure=age');
    await choose(user, 'Chart', 'scatter');
    expect(window.location.search).toBe('?measure=age&chart=scatter');
    expect(screen.queryByRole('combobox', { name: 'Slice by' })).toBeNull();
    const plot = await screen.findByRole('slider', { name: 'Scatter plot, issue by issue' });
    const latest = Number(plot.getAttribute('aria-valuenow'));
    expect(latest).toBeGreaterThan(0);
    plot.focus();
    await user.keyboard('{ArrowLeft}');
    expect(plot.getAttribute('aria-valuenow')).toBe(String(latest - 1));
    expect(screen.getByRole('link', { name: /^WEB-|^[A-Z]+-\d/ })).toBeTruthy();
  });

  it('holds a clicked dot, so the pointer can go to its link', async () => {
    // Made a month apart, so each dot has a place of its own.
    const issue = listRows.issue.map((each, n) => ({ ...each, created_at: `2026-0${(n % 9) + 1}-01T09:00:00.000Z` }));
    const user = open('insights', '?measure=age&chart=scatter', listStore({ issue }));
    const plot = await screen.findByRole('slider', { name: 'Scatter plot, issue by issue' });
    vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      bottom: 100,
      width: 100,
      height: 100,
    } as DOMRect);
    const now = () => plot.getAttribute('aria-valuenow');
    const latest = now();
    // The oldest is in the top left corner, the latest in the bottom right one.
    const oldest = { target: plot, coords: { clientX: 0, clientY: 0 } };
    const newest = { target: plot, coords: { clientX: 100, clientY: 100 } };
    const click = { keys: '[MouseLeft]', target: plot };
    await user.pointer([oldest, click]);
    expect(now()).not.toBe(latest);
    const held = now();
    await user.pointer(newest);
    expect(now()).toBe(held);
    // A second click on the held dot lets it go.
    await user.pointer([oldest, click]);
    await user.pointer(newest);
    expect(now()).toBe(latest);
  });

  it('asks which status for time in status', async () => {
    const user = open('insights', '?measure=status_time');
    await choose(user, 'Status', 'todo');
    expect(window.location.search).toBe('?measure=status_time&in=todo');
    expect(screen.getByRole('heading', { name: 'Time in Todo by status, last 12 weeks' })).toBeTruthy();
  });
});
