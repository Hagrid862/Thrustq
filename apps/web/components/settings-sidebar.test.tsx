// @vitest-environment jsdom
import { Sidebar } from '@lurtia/lurt';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberAppPage } from '../lib/settings/return';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore, WORKSPACE } from '../lib/store/sidebar-fixture';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { SettingsSidebar } from './settings-sidebar';
import { currentItem } from './sidebar-item';

const page = vi.hoisted(() => ({ pathname: '' }));
vi.mock('next/navigation', () => ({ usePathname: () => page.pathname }));

const personal = ['Profile', 'Notifications', 'Appearance', 'Keyboard shortcuts', 'Sessions', 'API tokens'];
const everyone = [...personal, 'General', 'Members', 'Teams', 'Labels', 'Templates'];

function open(userId: string, store = sidebarStore()) {
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <Sidebar role="none" variant="docked" value={currentItem}>
          <SettingsSidebar workspace="acme" />
        </Sidebar>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return within(screen.getByRole('navigation', { name: 'Settings' }));
}

const names = (nav: ReturnType<typeof open>) => nav.getAllByRole('link').map((link) => link.textContent);

describe('SettingsSidebar', () => {
  beforeEach(() => {
    page.pathname = '/acme/settings/sessions';
    sessionStorage.clear();
  });
  afterEach(cleanup);

  it('lists every settings page for an owner, the open one marked', () => {
    const nav = open(ANA);
    expect(names(nav)).toEqual([...everyone, 'Integrations', 'Webhooks', 'Import']);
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

  it('has the project whose settings are open on top, and none that the person can’t see', () => {
    page.pathname = '/acme/project/SITE/settings';
    const current = open(ANA).getByRole('link', { current: 'page' });
    expect(current.getAttribute('href')).toBe('/acme/project/SITE/settings');
    expect(current.textContent).toContain('Website');
    cleanup();
    page.pathname = '/acme/project/OPS/settings';
    expect(names(open(BEN))).toEqual(everyone);
  });

  it('leads back to the page the person came from, else to My issues', async () => {
    open(ANA);
    const back = () => screen.getByRole('link', { name: 'Back to app' }).getAttribute('href');
    expect(back()).toBe('/acme/my-issues');
    cleanup();
    rememberAppPage(BEN, 'acme', '/acme/inbox');
    rememberAppPage(ANA, 'acme', '/acme/project/SITE?status=todo');
    open(ANA);
    await waitFor(() => expect(back()).toBe('/acme/project/SITE?status=todo'));
  });
});
