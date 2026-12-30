// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAnnouncements } from '../lib/announce';
import { id } from '../lib/local-db/testing';
import { CURRENT_CYCLE, cycleRows, cycleStore, NEXT_CYCLE, NOW } from '../lib/store/cycle-fixture';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { findPicker } from '../lib/testing/overlay';
import { fakeEngine } from './issue-picker-testing';
import { IssueView } from './issue-view';

// #426: the Cycle row of the issue view.

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

function setup(store: Store) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <IssueView workspace="acme" issueRef="WEB-42" />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

const off = { team: cycleRows.team.map((team) => ({ ...team, cycles_enabled: false })) };
const row = () => screen.queryByRole('button', { name: /^Cycle:/ });

describe('IssueProperties: Cycle row', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    resetAnnouncements();
  });

  it('shows "No cycle" for an issue in none while the team has cycles on', () => {
    setup(cycleStore());
    expect(row()?.getAttribute('aria-label')).toBe('Cycle: No cycle');
  });

  it('names the cycle the issue is in, with its dates', () => {
    setup(cycleStore({ cycle_id: CURRENT_CYCLE }));
    expect(row()?.getAttribute('aria-label')).toBe('Cycle: Cycle 2, Dec 14 – Dec 27');
    expect(row()?.textContent).toBe('Cycle 2');
  });

  it('has no row while the team has cycles off and the issue is in none, and keeps one for an issue still in a cycle', () => {
    setup(cycleStore({}, off));
    expect(row()).toBeNull();
    cleanup();
    setup(cycleStore({ cycle_id: CURRENT_CYCLE }, off));
    expect(row()).not.toBeNull();
  });

  it('sets the cycle from the keyboard: Enter on the row opens the picker, a pick sets it', async () => {
    const { user, mutate } = setup(cycleStore());
    (row() as HTMLElement).focus();
    await user.keyboard('{Enter}');
    await findPicker('Set cycle');
    await user.keyboard('cycle 3{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_cycle', { issue_id: ISSUE, cycle_id: NEXT_CYCLE });
    await waitFor(() => expect(document.activeElement).toBe(row()));
  });

  it('says a change that comes from a pull, in the polite region', async () => {
    const store = cycleStore();
    setup(store);
    act(() =>
      store.batch((tx) =>
        tx.replaceConfirmed({
          ...cycleRows,
          issue: [{ ...(cycleRows.issue[0] as SyncRow<'issue'>), cycle_id: NEXT_CYCLE }, ...cycleRows.issue.slice(1)],
        }),
      ),
    );
    expect(await screen.findByText('Cycle changed to Cycle 3')).toBeTruthy();
  });
});
