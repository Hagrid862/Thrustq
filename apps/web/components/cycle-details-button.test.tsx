// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT, cyclePagesRows, cyclePagesStore, NOW, PAST, UPCOMING } from '../lib/store/cycle-pages-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import type { TableRows } from '../lib/store/tables';
import { setViewportWidth } from '../lib/testing/viewport';
import { CycleDetailsButton } from './cycle-details-button';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';

// #705: "Cycle details" of a cycle page: scope, completed, capacity, the burn-up chart and the description.

vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

beforeEach(() => {
  setViewportWidth(1440);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
});

async function open(
  cycleId: string,
  { userId = BEN, overrides = {} as TableRows, status = pulled, partial = false } = {},
) {
  const store = cyclePagesStore(overrides);
  if (partial) store.batch((tx) => tx.setPartial(true));
  const engine = fakeEngine(status);
  const cycle = [...(overrides.cycle ?? cyclePagesRows.cycle)].find((row) => row.id === cycleId) as SyncRow<'cycle'>;
  const user = userEvent.setup();
  render(
    <ListProviders store={store} userId={userId} engine={engine}>
      <CycleDetailsButton cycle={cycle} />
    </ListProviders>,
  );
  await user.click(screen.getByRole('button', { name: 'Cycle details' }));
  const dialog = await screen.findByRole('dialog');
  return { user, engine, dialog };
}

/** "Scope4": each number with its name. */
const stats = (dialog: HTMLElement) => Array.from(dialog.querySelectorAll('dl > div'), (stat) => stat.textContent);

const described = cyclePagesRows.cycle.map((row) => (row.id === CURRENT ? { ...row, description: 'Ship it' } : row));

describe('CycleDetailsDialog', () => {
  it('shows the running cycle’s numbers, its capacity and the chart', async () => {
    const { dialog } = await open(CURRENT);
    expect(within(dialog).getByRole('heading', { name: 'Cycle 2' })).toBeTruthy();
    expect(stats(dialog)).toEqual(['Scope4', 'Started1', 'Completed1', 'Capacity1400% used, from the last cycle']);
    const chart = within(dialog).getByRole('slider', { name: 'Burn-up chart, day by day' });
    expect(chart.getAttribute('aria-valuetext')).toBe('Dec 14: Scope 4, Started 1, Completed 1, Even pace 0');
    expect(within(dialog).getByRole('table')).toBeTruthy();
  });

  it('splits the scope by person, label, priority and project', async () => {
    const { dialog, user } = await open(CURRENT);
    const breakdown = within(dialog).getByRole('region', { name: 'Breakdown' });
    const rows = () =>
      within(breakdown)
        .getAllByRole('listitem')
        .map((row) => row.querySelector('.sr-only')?.textContent);
    const total = (sentences: (string | null | undefined)[]) =>
      sentences.reduce((sum, text) => sum + Number(/(\d+) of (\d+) done/.exec(text ?? '')?.[2] ?? 0), 0);

    expect(total(rows())).toBe(4);
    expect(rows().join()).toContain('Unassigned:');
    await user.click(within(breakdown).getByRole('radio', { name: 'Priority' }));
    expect(total(rows())).toBe(4);
    expect(rows().join()).not.toContain('Unassigned');
    await user.click(within(breakdown).getByRole('radio', { name: 'Projects' }));
    expect(total(rows())).toBe(4);
  });

  it('moves through the days of a finished cycle with the arrow keys', async () => {
    const { dialog, user } = await open(PAST);
    expect(stats(dialog)).toEqual(['Scope1', 'Started0', 'Completed1']);
    const chart = within(dialog).getByRole('slider');
    expect(chart.getAttribute('aria-valuenow')).toBe('13');
    chart.focus();
    await user.keyboard('{Home}{ArrowRight}');
    expect(chart.getAttribute('aria-valuenow')).toBe('1');
    expect(chart.getAttribute('aria-valuetext')).toContain('Dec 1:');
  });

  it('shows no numbers while Activity is still being read', async () => {
    const { dialog } = await open(PAST, { partial: true });
    expect(within(dialog).getByText('Loading…')).toBeTruthy();
    expect(within(dialog).queryByRole('slider')).toBeNull();
    expect(stats(dialog)).toEqual([]);
  });

  it('says when the chart of an upcoming cycle starts', async () => {
    const { dialog } = await open(UPCOMING);
    expect(within(dialog).getByText('The chart starts on Dec 28.')).toBeTruthy();
    expect(within(dialog).queryByRole('slider')).toBeNull();
  });

  it('lets an owner write the description', async () => {
    const { dialog, user, engine } = await open(CURRENT, { userId: ANA, overrides: { cycle: described } });
    await user.click(within(dialog).getByRole('button', { name: 'Edit description' }));
    const editor = within(dialog).getByRole('textbox', { name: 'Description' });
    await user.type(editor, ' today');
    await user.click(within(dialog).getByRole('button', { name: 'Save description' }));
    expect(engine.mutate).toHaveBeenCalledWith('cycle.set_description', {
      cycle_id: CURRENT,
      description: 'Ship it today',
    });
    await waitFor(() => expect(within(dialog).queryByRole('textbox')).toBeNull());
    expect(await within(dialog).findByText('Ship it today')).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Edit description' }));
  });

  it('keeps a description being written when Esc is pressed', async () => {
    const { dialog, user } = await open(CURRENT, { userId: ANA, overrides: { cycle: described } });
    await user.click(within(dialog).getByRole('button', { name: 'Edit description' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Description' }), ' today{Escape}');
    const editor = screen.getByRole('textbox', { name: 'Description' }) as HTMLTextAreaElement;
    expect(editor.value).toBe('Ship it today');
    // With nothing changed, Esc closes the dialog as before.
    await user.clear(editor);
    await user.type(editor, 'Ship it{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows a member the description, with nothing to edit', async () => {
    const { dialog } = await open(CURRENT, { overrides: { cycle: described } });
    expect(await within(dialog).findByText('Ship it')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Edit description' })).toBeNull();
  });
});
