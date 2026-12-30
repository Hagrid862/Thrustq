// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore, WORKSPACE } from '../lib/store/sidebar-fixture';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { SettingsPageColumn } from './settings-page';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
const page = vi.hoisted(() => ({ pathname: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => page.pathname,
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => navigation,
}));

const personal = ['Profile', 'Notifications', 'Appearance', 'Keyboard shortcuts', 'Sessions', 'API tokens'];
const everyone = [...personal, 'General', 'Members', 'Teams', 'Labels', 'Templates'];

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
  beforeEach(() => {
    page.pathname = '/acme/settings/sessions';
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const names = (nav: ReturnType<typeof open>) => nav.getAllByRole('link').map((link) => link.textContent);

  it('lists every settings page for an owner, the open one marked', () => {
    const nav = open(ANA);
    expect(names(nav)).toEqual([...everyone, 'Integrations', 'Webhooks']);
    expect(nav.getByRole('link', { current: 'page' }).textContent).toBe('Sessions');
    expect(nav.getByRole('link', { name: 'Webhooks' }).getAttribute('href')).toBe('/acme/settings/webhooks');
  });

  it('leaves the owner’s pages out for a member and an admin', () => {
    expect(names(open(BEN))).toEqual(everyone);
    cleanup();
    const members = sidebarRows.workspace_member.map((row) =>
      row.user_id === BEN ? { ...row, role: 'admin' as const } : row,
    );
    expect(names(open(BEN, sidebarStore({ workspace_member: members })))).toEqual(everyone);
  });

  it('marks Teams on the settings of a team, and General only on its own page', () => {
    page.pathname = '/acme/settings/teams/t1';
    expect(open(ANA).getByRole('link', { current: 'page' }).textContent).toBe('Teams');
    cleanup();
    page.pathname = '/acme/settings';
    expect(open(ANA).getByRole('link', { current: 'page' }).textContent).toBe('General');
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
