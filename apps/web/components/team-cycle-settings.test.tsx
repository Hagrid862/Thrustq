// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_CYCLE, cycleRows, NEXT_CYCLE, NOW } from '../lib/store/cycle-fixture';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarStore, TEAM } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { SyncStatusTracker } from '../lib/sync/status';
import { findPicker, pickDate } from '../lib/testing/overlay';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { AppShell } from './app-shell';
import { TeamSettings } from './team-settings';

// #426: the Cycles section of team settings: owners turn cycles on, choose the length and the start day, and rename
// the running and upcoming cycles. Members never see the page.

vi.mock('next/navigation', () => ({
  usePathname: () => `/acme/team/${TEAM}/settings`,
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
// The automations section asks the API itself; `team-git-automation.test.tsx` covers it.
vi.mock('./team-git-automation', () => ({ TeamGitAutomation: () => null }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const WORKSPACE = cycleRows.workspace[0]?.id as string;
const applied: MutationOutcome = { status: 'applied', result: {} };
const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

/** Cycles off: the team has none of its cycles yet, as before an owner turns them on. */
const offTeams = cycleRows.team.map((team) => ({ ...team, cycles_enabled: false }));

function store(on: boolean): Store {
  return sidebarStore({ team: on ? cycleRows.team : offTeams, cycle: on ? cycleRows.cycle : [] });
}

function setup({
  userId = ANA,
  on = true,
  data = store(on),
  online = true,
  answer = applied,
}: {
  userId?: string;
  on?: boolean;
  online?: boolean;
  answer?: MutationOutcome;
  data?: Store;
} = {}) {
  const tracker = new SyncStatusTracker({ online, hasCopy: true, catchingUp: false });
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(answer) }));
  const engine = {
    mutate,
    getStatus: () => tracker.get(),
    subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
  } as unknown as SyncEngine;
  const user = userEvent.setup();
  render(
    <StoreProvider store={data}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <AppShell sidebar={null} sidebarCollapsed={false} sidebarWidth={null}>
            <TeamSettings teamId={TEAM} />
          </AppShell>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate, store: data };
}

const section = () => screen.getByRole('region', { name: 'Cycles' });
const toggle = () => within(section()).getByRole('switch', { name: 'Use cycles' }) as HTMLInputElement;
const autoAdd = () =>
  within(section()).getByRole('switch', { name: 'Add started issues to the current cycle' }) as HTMLInputElement;
const cycleList = () => within(section()).queryByRole('list', { name: 'Current and upcoming cycles' });
const rowTexts = () =>
  within(cycleList() as HTMLElement)
    .getAllByRole('listitem')
    .map((item) => item.textContent);

describe('TeamCycleSettings', () => {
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

  it('shows an owner cycles off, with the stored length and start day, and no list', () => {
    setup({ on: false });
    expect(toggle().checked).toBe(false);
    expect(within(section()).getByRole('button', { name: 'Cycle length: 2 weeks' })).toBeTruthy();
    expect(within(section()).getByRole('button', { name: 'Start day: Monday' })).toBeTruthy();
    expect(within(section()).getByRole('button', { name: 'Cooldown: None' })).toBeTruthy();
    expect(autoAdd().checked).toBe(false);
    expect(cycleList()).toBeNull();
  });

  it('turns cycles on with one online mutation and shows the switch on at once', async () => {
    const { user, mutate } = setup({ on: false });
    await user.click(toggle());
    expect(mutate).toHaveBeenCalledWith('team.set_cycle_settings', { team_id: TEAM, cycles_enabled: true });
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Cycles turned on'));
    expect(toggle().checked).toBe(true);
  });

  it('lists the current cycle and the two after it, not the over ones', () => {
    setup();
    expect(toggle().checked).toBe(true);
    expect(rowTexts()).toEqual([
      // The clock is on the current cycle's first day: there is no day to end it on yet.
      'Cycle 2Current · Dec 14 – Dec 27Rename',
      'Cycle 3Upcoming · Dec 28 – Jan 10, 2027RenameEdit dates',
      'Cycle 4Upcoming · Jan 11, 2027 – Jan 24, 2027RenameEdit dates',
    ]);
  });

  it('shows the three cycles once the pull brings them after the owner turns cycles on', async () => {
    const { user, store: data } = setup({ on: false });
    await user.click(toggle());
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Cycles turned on'));
    expect(cycleList()).toBeNull();
    act(() =>
      data.batch((tx) => {
        for (const team of cycleRows.team) tx.putConfirmed('team', team);
        for (const cycle of cycleRows.cycle.filter((row) => row.team_id === TEAM && row.number > 1))
          tx.putConfirmed('cycle', cycle);
      }),
    );
    expect(rowTexts()).toHaveLength(3);
    expect(toggle().checked).toBe(true);
  });

  it('changes the length, the start day and the cooldown through their pickers', async () => {
    const { user, mutate } = setup();
    const pick = async (button: string, picker: string, typed: string) => {
      await user.click(within(section()).getByRole('button', { name: button }));
      await findPicker(picker);
      await user.keyboard(`${typed}{Enter}`);
    };

    await pick('Cycle length: 2 weeks', 'Cycle length', '8');
    await waitFor(() =>
      expect(mutate).toHaveBeenLastCalledWith('team.set_cycle_settings', { team_id: TEAM, cycle_length_weeks: 8 }),
    );
    await waitFor(() => expect(within(section()).getByRole('button', { name: 'Cycle length: 8 weeks' })).toBeTruthy());

    await pick('Start day: Monday', 'Start day', 'fri');
    await waitFor(() =>
      expect(mutate).toHaveBeenLastCalledWith('team.set_cycle_settings', { team_id: TEAM, cycle_start_weekday: 5 }),
    );

    await waitFor(() =>
      expect(
        within(section()).getByRole('button', { name: 'Cooldown: None' }).getAttribute('aria-disabled'),
      ).toBeNull(),
    );
    await pick('Cooldown: None', 'Cooldown', '2 w');
    await waitFor(() =>
      expect(mutate).toHaveBeenLastCalledWith('team.set_cycle_options', { team_id: TEAM, cooldown_weeks: 2 }),
    );
    await waitFor(() => expect(within(section()).getByRole('button', { name: 'Cooldown: 2 weeks' })).toBeTruthy());
  });

  it('turns auto-add on with one online mutation', async () => {
    const { user, mutate } = setup();
    await user.click(autoAdd());
    expect(mutate).toHaveBeenCalledWith('team.set_cycle_options', { team_id: TEAM, auto_add: true });
    await waitFor(() => expect(autoAdd().checked).toBe(true));
  });

  it('ends the running cycle after it is confirmed', async () => {
    vi.setSystemTime(new Date('2026-12-16T12:00:00.000Z'));
    const { user, mutate } = setup();
    // Each button's name holds the text on it (WCAG 2.5.3).
    for (const button of within(cycleList() as HTMLElement).getAllByRole('button', { hidden: true })) {
      expect(button.getAttribute('aria-label')).toContain(button.textContent);
    }
    await user.click(screen.getByRole('button', { name: 'End Cycle 2' }));
    const dialog = screen.getByRole('alertdialog', { name: 'End Cycle 2 now?' });
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'End cycle' }));
    expect(mutate).toHaveBeenCalledWith('cycle.end', { cycle_id: CURRENT_CYCLE });
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Cycle 2 ended'));
  });

  it('offers no early end and no new dates for the cycles kept after turning cycles off', () => {
    setup({ data: sidebarStore({ team: offTeams, cycle: cycleRows.cycle }) });
    expect(screen.getByRole('button', { name: 'Rename Cycle 2' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'End Cycle 2' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit dates of Cycle 3' })).toBeNull();
  });

  it('gives an upcoming cycle new dates, and checks them first', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'Edit dates of Cycle 3' }));
    const form = screen.getByRole('form', { name: 'Dates of Cycle 3' });
    const first = () => within(form).getByRole('button', { name: /^First day:/ });
    const last = () => within(form).getByRole('button', { name: /^Last day:/ });
    expect(document.activeElement).toBe(first());

    await pickDate(user, last(), 'Last day', '2027-03-01');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    expect(within(form).getByRole('alert').textContent).toBe('A cycle is at most 8 weeks.');
    // Today and the days before it are not offered as the first day.
    await user.click(first());
    const days = await findPicker('First day');
    await user.keyboard('2026-12-14');
    expect(within(days).queryAllByRole('option')).toEqual([]);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('form', { name: 'Dates of Cycle 3' })).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();

    await pickDate(user, first(), 'First day', '2027-01-04');
    await pickDate(user, last(), 'Last day', '2027-01-17');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    expect(mutate).toHaveBeenCalledWith('cycle.set_dates', {
      cycle_id: NEXT_CYCLE,
      starts_on: '2027-01-04',
      ends_on: '2027-01-17',
    });
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Dates of Cycle 3' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit dates of Cycle 3' })),
    );
  });

  it('says why the server refused dates, and cancels with Esc', async () => {
    const { user } = setup({ answer: rejected('invalid_cycle') });
    await user.click(screen.getByRole('button', { name: 'Edit dates of Cycle 3' }));
    const form = screen.getByRole('form', { name: 'Dates of Cycle 3' });
    await pickDate(user, within(form).getByRole('button', { name: /^First day:/ }), 'First day', '2026-12-21');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(form).getByRole('alert').textContent).toContain('These dates can’t be used.'));
    within(form)
      .getByRole('button', { name: /^Last day:/ })
      .focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Dates of Cycle 3' })).toBeNull();
  });

  it('ignores a click while offline', async () => {
    const { user, mutate } = setup({ online: false, on: false });
    await user.click(toggle());
    expect(mutate).not.toHaveBeenCalled();
    expect(toggle().checked).toBe(false);
  });

  it('keeps the switch focused after it is used', async () => {
    const { user } = setup({ on: false });
    toggle().focus();
    await user.keyboard(' ');
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Cycles turned on'));
    expect(document.activeElement).toBe(toggle());
  });

  it('puts the control back and says why when the server refuses', async () => {
    const { user } = setup({ on: false, answer: rejected('forbidden') });
    await user.click(toggle());
    expect((await within(section()).findByRole('alert')).textContent).toBe('Only owners and admins can change cycles.');
    expect(toggle().checked).toBe(false);
  });

  it('disables the controls offline and says it needs a connection', () => {
    setup({ online: false });
    expect(toggle().getAttribute('aria-disabled')).toBe('true');
    expect(within(section()).getByText('Needs a connection')).toBeTruthy();
  });

  it('renames a cycle with Enter, takes the name off with an empty field, and cancels with Esc', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'Rename Cycle 3' }));
    const field = screen.getByRole('textbox', { name: 'Name of Cycle 3' });
    expect(document.activeElement).toBe(field);
    await user.type(field, 'Spring push{Enter}');
    expect(mutate).toHaveBeenCalledWith('cycle.rename', { cycle_id: NEXT_CYCLE, name: 'Spring push' });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Name of Cycle 3' })).toBeNull());
    // The focus is back on the row's button.
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename Cycle 3' })));

    await user.click(screen.getByRole('button', { name: 'Rename Cycle 2' }));
    await user.type(screen.getByRole('textbox', { name: 'Name of Cycle 2' }), 'x{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Name of Cycle 2' })).toBeNull();
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('gives focus back to "Rename" after Enter and Esc even when a frame runs before the row is drawn again', async () => {
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });
    try {
      const { user } = setup();
      const rename = () => screen.getByRole('button', { name: 'Rename Cycle 3' });

      await user.click(rename());
      await user.type(screen.getByRole('textbox', { name: 'Name of Cycle 3' }), 'Spring push{Enter}');
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Name of Cycle 3' })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(rename()));

      await user.click(rename());
      await user.type(screen.getByRole('textbox', { name: 'Name of Cycle 3' }), 'x{Escape}');
      await waitFor(() => expect(document.activeElement).toBe(rename()));
    } finally {
      frame.mockRestore();
    }
  });

  it('sends null for an empty name of a cycle that has one', async () => {
    const named: SyncRow<'cycle'> = { ...(cycleRows.cycle[1] as SyncRow<'cycle'>), name: 'Launch' };
    const { user, mutate, store: data } = setup();
    act(() => data.batch((tx) => tx.putConfirmed('cycle', named)));
    await user.click(screen.getByRole('button', { name: 'Rename Launch' }));
    const field = screen.getByRole('textbox', { name: 'Name of Cycle 2' }) as HTMLInputElement;
    expect(field.value).toBe('Launch');
    await user.clear(field);
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledWith('cycle.rename', { cycle_id: CURRENT_CYCLE, name: null });
  });

  it('refuses a name that is too long and keeps the field open', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'Rename Cycle 2' }));
    await user.type(screen.getByRole('textbox', { name: 'Name of Cycle 2' }), 'x'.repeat(81));
    await user.keyboard('{Enter}');
    const form = screen.getByRole('textbox', { name: 'Name of Cycle 2' }).closest('form') as HTMLElement;
    expect(within(form).getByRole('alert').textContent).toBe('Use 80 characters or fewer.');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('shows a member the same Not found as for a page that does not exist, with no cycle controls', () => {
    setup({ userId: BEN });
    expect(screen.queryByRole('region', { name: 'Cycles' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Use cycles' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Not found' })).toBeTruthy();
  });
});
