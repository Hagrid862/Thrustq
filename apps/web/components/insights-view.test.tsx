// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { dashboardCharts } from '../lib/insights/dashboard';
import { listRows, listStore } from '../lib/store/list-fixture';
import { BEN, sidebarRows } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { DashboardView } from './dashboard-view';
import { InsightsView } from './insights-view';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

const owner = { userId: BEN, workspaceId: sidebarRows.workspace[0]?.id as string };

function open(page: 'insights' | 'dashboard' = 'insights', search = '', store = listStore()) {
  window.history.replaceState(null, '', `/acme/${page}${search}`);
  render(
    <ListProviders store={store} userId={BEN} engine={fakeEngine(pulled)}>
      {page === 'insights' ? <InsightsView workspace="acme" /> : <DashboardView workspace="acme" />}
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
    // Ben: three issues, none in Backlog, two Todo, one In Progress.
    const ben = within(screen.getByRole('table')).getByRole('rowheader', { name: 'Ben' }).closest('tr');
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

  it('can be emptied and started again', async () => {
    window.localStorage.setItem(`thrustq:dashboard:${BEN}:${owner.workspaceId}`, '[]');
    const user = open('dashboard');
    await user.click(screen.getByRole('button', { name: 'Restore the default charts' }));
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(4);
  });
});
