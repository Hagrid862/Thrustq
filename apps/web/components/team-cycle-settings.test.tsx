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
import { findPicker } from '../lib/testing/overlay';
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
  online = true,
  answer = applied,
}: {
  userId?: string;
  on?: boolean;
  online?: boolean;
  answer?: MutationOutcome;
} = {}) {
  const tracker = new SyncStatusTracker({ online, hasCopy: true, catchingUp: false });
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(answer) }));
  const engine = {
    mutate,
    getStatus: () => tracker.get(),
    subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
  } as unknown as SyncEngine;
  const data = store(on);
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
    expect(within(section()).getByRole('radio', { name: '2 weeks' })).toHaveProperty('checked', true);
    expect(within(section()).getByRole('button', { name: 'Start day: Monday' })).toBeTruthy();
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
      'Cycle 2Current · Dec 14 – Dec 27Rename',
      'Cycle 3Upcoming · Dec 28 – Jan 10, 2027Rename',
      'Cycle 4Upcoming · Jan 11, 2027 – Jan 24, 2027Rename',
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

  it('changes the length with the keyboard and the start day through its picker', async () => {
    const { user, mutate } = setup();
    within(section()).getByRole('radio', { name: '2 weeks' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(mutate).toHaveBeenCalledWith('team.set_cycle_settings', { team_id: TEAM, cycle_length_weeks: 3 });
    await waitFor(() =>
      expect(within(section()).getByRole('radio', { name: '3 weeks' })).toHaveProperty('checked', true),
    );

    await user.click(within(section()).getByRole('button', { name: 'Start day: Monday' }));
    await findPicker('Start day');
    await user.keyboard('fri{Enter}');
    await waitFor(() =>
      expect(mutate).toHaveBeenLastCalledWith('team.set_cycle_settings', { team_id: TEAM, cycle_start_weekday: 5 }),
    );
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
    expect((await within(section()).findByRole('alert')).textContent).toBe('Only owners can change cycles.');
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
