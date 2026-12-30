// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDraft } from '../lib/issue/create-issue';
import { id, WEB } from '../lib/local-db/testing';
import { CURRENT_CYCLE, cycleRows, cycleStore, NEXT_CYCLE, NOW } from '../lib/store/cycle-fixture';
import { StoreProvider } from '../lib/store/hooks';
import { ANA } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { findPicker } from '../lib/testing/overlay';
import { clearToasts } from '../lib/toast';
import { CreateIssueDialog } from './create-issue-dialog';
import { fakeEngine } from './issue-picker-testing';

// #426: the cycle chip of the create issue form, there while the project's team has cycles on.

function setup(store = cycleStore(), initial = emptyDraft(WEB)) {
  const fake = fakeEngine({ status: 'applied', result: { number: 43 } });
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <CreateIssueDialog open onOpenChange={vi.fn()} initial={initial} onOpenIssue={vi.fn()} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { ...fake, user };
}

const dialog = () => screen.getByRole('dialog', { name: 'Create issue' });
const chip = (name: RegExp | string) => within(dialog()).getByRole('button', { name });

describe('CreateIssueDialog: cycle', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    clearToasts();
  });

  it('has a Cycle chip in the full form, and creates the issue in the cycle picked with the keyboard', async () => {
    const { user, mutate } = setup();
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Plan the launch');
    await user.click(within(dialog()).getByRole('button', { name: /^Add details/ }));
    expect(chip('Cycle: none').textContent).toContain('Cycle');
    chip('Cycle: none').focus();
    await user.keyboard('{Enter}');
    await findPicker('Set cycle');
    await user.keyboard('cycle 3{Enter}');
    expect(chip(/^Cycle: Cycle 3/)).toBeTruthy();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(mutate).toHaveBeenCalledWith(
      'issue.create',
      expect.objectContaining({ title: 'Plan the launch', cycle_id: NEXT_CYCLE }),
    );
  });

  it('sends no cycle when none is chosen', async () => {
    const { user, mutate } = setup();
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Plain issue');
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.[1]).not.toHaveProperty('cycle_id');
  });

  it('has no Cycle chip while the project’s team has cycles off', async () => {
    const off = { team: cycleRows.team.map((team) => ({ ...team, cycles_enabled: false })) };
    const { user } = setup(cycleStore({}, off));
    await user.click(within(dialog()).getByRole('button', { name: /^Add details/ }));
    expect(within(dialog()).queryByRole('button', { name: /^Cycle:/ })).toBeNull();
  });

  it('keeps a cycle the opener chose, counts it as content, and drops it with a note when the project is of another team', async () => {
    const { user } = setup(cycleStore(), { ...emptyDraft(WEB), cycleId: CURRENT_CYCLE });
    await user.click(within(dialog()).getByRole('button', { name: /^Add details/ }));
    expect(chip(/^Cycle: Cycle 2/)).toBeTruthy();
    // Mobile is in Apps, another team than the cycle's.
    await user.click(chip('Project: Triage'));
    await findPicker('Project');
    await user.keyboard('mobile{Enter}');
    expect(within(dialog()).getByRole('status').textContent).toContain('The cycle was removed');
    expect(within(dialog()).queryByRole('button', { name: /^Cycle:/ })).toBeNull();
  });
});
