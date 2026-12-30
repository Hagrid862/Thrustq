// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, sidebarStore, TEAM, WORKSPACE } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { InviteButton } from './invite-button';

const page = vi.hoisted(() => ({ pathname: '' }));
vi.mock('next/navigation', () => ({ usePathname: () => page.pathname }));

async function invite(pathname: string, state = 'idle') {
  page.pathname = pathname;
  const status = { state, pending: 0, stopped: null, hasCopy: true };
  const engine = { mutate: vi.fn(), pull: vi.fn(), getStatus: () => status, subscribeStatus: () => () => {} };
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncEngineProvider value={engine as never}>
        <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
          <InviteButton />
        </SyncIdentityProvider>
      </SyncEngineProvider>
    </StoreProvider>,
  );
  await userEvent.setup().click(screen.getByRole('button', { name: 'Invite people' }));
}

describe('InviteButton', () => {
  afterEach(cleanup);

  it.each([
    ['the workspace on Members', '/acme/settings/members', 'Invite people to Acme'],
    ['the team on its settings', `/acme/settings/teams/${TEAM}`, 'Invite people to Web'],
    ['the project on its settings', '/acme/project/WEB/settings', 'Invite people to Web Triage'],
  ])('invites to %s', async (_what, pathname, name) => {
    await invite(pathname);
    expect(await screen.findByRole('dialog', { name })).toBeDefined();
  });

  it('opens nothing offline', async () => {
    await invite('/acme/settings/members', 'offline');
    expect(screen.getByRole('button', { name: 'Invite people' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
