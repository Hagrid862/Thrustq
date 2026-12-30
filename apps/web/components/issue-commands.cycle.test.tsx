// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { id } from '../lib/local-db/testing';
import { CURRENT_CYCLE, cycleRows, cycleStore, LATER_CYCLE, NEXT_CYCLE, NOW } from '../lib/store/cycle-fixture';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { commandTitles } from '../lib/testing/command-menu';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueCommands } from './issue-commands';
import { fakeEngine } from './issue-picker-testing';

// The "⋯" menu and `⌘K` can leave the page (deleting and duplicating an issue), so they ask for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

// #426: "Add to cycle…" and "Remove from cycle" in the command menu.

function setup(store: Store = cycleStore()) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <CommandMenuProvider>
            <IssueCommands issueId={ISSUE} workspace="acme" />
          </CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};
const titles = commandTitles;

describe('IssueCommands: cycles', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    resetAnnouncements();
  });

  it('lists "Add to cycle…" for an issue in no cycle, and no "Remove from cycle"', async () => {
    const { user } = setup();
    await open(user);
    expect(titles()).toContain('WEB-42 Add to cycle…');
    expect(titles()).not.toContain('WEB-42 Remove from cycle');
  });

  it('adds the issue to a cycle through a step of the cycles it is not in, from the keyboard', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('add to cycle{Enter}');
    expect(titles()).toEqual([
      'Cycle 2 · Dec 14 – Dec 27 · Current',
      'Cycle 3 · Dec 28 – Jan 10, 2027',
      'Cycle 4 · Jan 11, 2027 – Jan 24, 2027',
    ]);
    await user.keyboard('cycle 4{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_cycle', { issue_id: ISSUE, cycle_id: LATER_CYCLE });
    expect(getAnnouncements().map((entry) => entry.text)).toContain('Added to Cycle 4');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens straight on the cycles with ⇧C, as in Linear', async () => {
    const { user, mutate } = setup();
    await user.keyboard('{Shift>}C{/Shift}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    expect(titles()).toHaveLength(3);
    await user.keyboard('cycle 3{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_cycle', { issue_id: ISSUE, cycle_id: NEXT_CYCLE });
  });

  it('leaves ⇧C alone while there is no cycle to add to', async () => {
    const off = { team: cycleRows.team.map((team) => ({ ...team, cycles_enabled: false })) };
    const { user } = setup(cycleStore({}, off));
    await user.keyboard('{Shift>}C{/Shift}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists "Remove from cycle" for an issue in a cycle, and leaves that cycle out of "Add to cycle…"', async () => {
    const { user, mutate } = setup(cycleStore({ cycle_id: CURRENT_CYCLE }));
    await open(user);
    expect(titles()).toContain('WEB-42 Remove from cycle');
    await user.keyboard('remove from{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_cycle', { issue_id: ISSUE, cycle_id: null });
    expect(getAnnouncements().map((entry) => entry.text)).toContain('Removed from cycle');
  });

  it('does not offer the cycle the issue is already in', async () => {
    const { user } = setup(cycleStore({ cycle_id: NEXT_CYCLE }));
    await open(user);
    await user.keyboard('add to cycle{Enter}');
    expect(titles()).toEqual(['Cycle 2 · Dec 14 – Dec 27 · Current', 'Cycle 4 · Jan 11, 2027 – Jan 24, 2027']);
  });

  it('lists neither command while the team has cycles off and the issue is in none', async () => {
    const off = { team: cycleRows.team.map((team) => ({ ...team, cycles_enabled: false })) };
    const { user } = setup(cycleStore({}, off));
    await open(user);
    expect(titles().filter((title) => /cycle/i.test(title))).toEqual([]);
  });

  it('lists only "Remove from cycle" when cycles went off but the issue is still in one', async () => {
    const off = { team: cycleRows.team.map((team) => ({ ...team, cycles_enabled: false })) };
    const { user } = setup(cycleStore({ cycle_id: CURRENT_CYCLE }, off));
    await open(user);
    expect(titles().filter((title) => /cycle/i.test(title))).toEqual(['WEB-42 Remove from cycle']);
  });
});
