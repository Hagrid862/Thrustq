// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore, WORKSPACE } from '../lib/store/sidebar-fixture';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { SettingsPageColumn } from './settings-nav';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/sessions',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => navigation,
}));

const personal = ['Profile', 'Notifications', 'Sessions', 'API tokens'];

function open(userId: string, store = sidebarStore()) {
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SettingsPageColumn>The page</SettingsPageColumn>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return within(screen.getByRole('navigation', { name: 'Settings' }));
}

describe('SettingsPageColumn', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const names = (nav: ReturnType<typeof open>) => nav.getAllByRole('link').map((link) => link.textContent);

  it('lists every settings page for an owner, the open one marked', () => {
    const nav = open(ANA);
    expect(names(nav)).toEqual([...personal, 'General', 'Integrations', 'Webhooks']);
    expect(nav.getByRole('link', { current: 'page' }).textContent).toBe('Sessions');
    expect(nav.getByRole('link', { name: 'Webhooks' }).getAttribute('href')).toBe('/acme/settings/webhooks');
  });

  it('lists only their own pages for a member, and the workspace’s for an admin without the owner’s', () => {
    expect(names(open(BEN))).toEqual(personal);
    cleanup();
    const members = sidebarRows.workspace_member.map((row) =>
      row.user_id === BEN ? { ...row, role: 'admin' as const } : row,
    );
    expect(names(open(BEN, sidebarStore({ workspace_member: members })))).toEqual([...personal, 'General']);
  });

  it('has the same pages in the select of a narrow screen, which opens the one picked', async () => {
    open(ANA);
    const user = userEvent.setup();
    const select = screen.getByRole('combobox', { name: 'Settings page' });
    expect(select.textContent).toBe('Sessions');
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: 'Integrations' }));
    expect(navigation.push).toHaveBeenCalledWith('/acme/settings/github');
  });
});
