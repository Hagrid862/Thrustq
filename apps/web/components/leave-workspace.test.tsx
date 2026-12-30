// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarStore, WORKSPACE } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { SyncStatusTracker } from '../lib/sync/status';
import { description } from '../lib/testing/description';
import { LAST_OWNER_CANT_LEAVE, LeaveWorkspace } from './leave-workspace';

function setup(userId: string, online = true) {
  const tracker = new SyncStatusTracker({ online, hasCopy: true, catchingUp: false });
  const settled = Promise.resolve({ status: 'applied', result: {} });
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled }));
  const pull = vi.fn(async () => {});
  const engine = {
    mutate,
    pull,
    getStatus: () => tracker.get(),
    subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
  };
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine as never}>
          <LeaveWorkspace />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user: userEvent.setup(), mutate, pull, button: screen.getByRole('button', { name: 'Leave workspace…' }) };
}

describe('LeaveWorkspace (#700)', () => {
  afterEach(cleanup);

  it('asks before leaving, then sends workspace.leave', async () => {
    const { user, mutate, pull, button } = setup(BEN);
    await user.click(button);
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave Acme?' });
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Leave workspace' }));
    expect(mutate).toHaveBeenCalledWith('workspace.leave', {});
    await waitFor(() => expect(pull).toHaveBeenCalled());
  });

  it('keeps the only owner from leaving, and says why', async () => {
    const { user, button } = setup(ANA);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(description(button)).toBe(LAST_OWNER_CANT_LEAVE);
    await user.click(button);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('is off without a connection', async () => {
    const { user, button } = setup(BEN, false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await user.click(button);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
