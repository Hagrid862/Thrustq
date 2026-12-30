// @vitest-environment jsdom
/** The shortcuts of every workspace page (#699): `?`, `G` then, `O` then. */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore, TEAM } from '../lib/store/sidebar-fixture';
import { rememberWorkspaces } from '../lib/sync/identity-hint';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { CommandMenuProvider } from './command-menu-provider';
import { ShellShortcuts } from './shell-shortcuts';

const navigation = vi.hoisted(() => ({ push: vi.fn(), pathname: '/acme' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: navigation.push }),
  usePathname: () => navigation.pathname,
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const openWorkspacePage = vi.hoisted(() => vi.fn());
vi.mock('../lib/workspace/use-workspaces', async (original) => ({
  ...(await original<typeof import('../lib/workspace/use-workspaces')>()),
  openWorkspacePage,
}));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;

function setup(userId: string, store = sidebarStore()) {
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <CommandMenuProvider>
          <ShellShortcuts workspace="acme" />
          <button type="button">Page</button>
        </CommandMenuProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return user;
}

describe('ShellShortcuts', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    navigation.pathname = '/acme';
    localStorage.clear();
  });

  it('opens another workspace from a list after O then W, and says when there is none (#716)', async () => {
    const user = setup(BEN);
    await user.keyboard('ow');
    expect(vi.mocked(toast)).toHaveBeenLastCalledWith('You’re in one workspace.');
    cleanup();

    rememberWorkspaces({
      userId: BEN,
      workspaces: [
        { id: WORKSPACE, name: 'Acme', slug: 'acme' },
        { id: 'w2', name: 'Globex', slug: 'globex' },
      ],
      canCreate: false,
    });
    const again = setup(BEN);
    await again.keyboard('ow');
    const menu = await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole('combobox')));
    await again.keyboard('{Enter}');
    expect(openWorkspacePage).toHaveBeenCalledWith('/globex/my-issues');
  });

  it('goes to the pages with G then a letter', async () => {
    const user = setup(BEN);
    await user.keyboard('gi');
    expect(navigation.push).toHaveBeenLastCalledWith('/acme/inbox');
    await user.keyboard('gm');
    expect(navigation.push).toHaveBeenLastCalledWith('/acme/my-issues');
    await user.keyboard('gt');
    expect(navigation.push).toHaveBeenLastCalledWith('/acme/project/WEB');
  });

  it('takes the team of the page for Triage', async () => {
    navigation.pathname = `/acme/team/${TEAM}`;
    const user = setup(ANA);
    await user.keyboard('gt');
    expect(navigation.push).toHaveBeenLastCalledWith('/acme/project/WEB');
  });

  it('takes the team of a cycle page too', async () => {
    // "Web" is not the first team of the sidebar, so the address is what names it.
    navigation.pathname = `/acme/team/${TEAM}/cycle/3`;
    const user = setup(ANA, sidebarStore({ team: sidebarRows.team.map((row) => ({ ...row, cycles_enabled: true })) }));
    await user.keyboard('gc');
    expect(navigation.push).toHaveBeenLastCalledWith(`/acme/team/${TEAM}/cycles`);
  });

  it('sends an owner to Settings and a member to their profile', async () => {
    await setup(ANA).keyboard('gs');
    expect(navigation.push).toHaveBeenLastCalledWith('/acme/settings');
    cleanup();
    await setup(BEN).keyboard('gs');
    expect(navigation.push).toHaveBeenLastCalledWith('/acme/settings/profile');
  });

  it('says when no team has cycles', async () => {
    const user = setup(BEN, sidebarStore({ team: sidebarRows.team.map((row) => ({ ...row, cycles_enabled: false })) }));
    await user.keyboard('gc');
    await user.keyboard('gv');
    expect(vi.mocked(toast).mock.calls).toEqual([['No team has cycles turned on.'], ['No team has cycles turned on.']]);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('opens a project from a list after O then P', async () => {
    const user = setup(BEN);
    await user.keyboard('op');
    const menu = await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole('combobox')));
    await user.keyboard('sec{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/project/SEC');
  });

  it('shows the shortcut sheet with ?, narrowed by what is typed', async () => {
    const user = setup(BEN);
    await user.keyboard('?');
    const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(sheet).getByText('Go to Inbox')).toBeTruthy();
    expect(within(sheet).getByText('Set status')).toBeTruthy();
    await user.type(within(sheet).getByRole('textbox', { name: 'Search shortcuts' }), 'inbox');
    expect(within(sheet).getByText('Go to Inbox')).toBeTruthy();
    expect(within(sheet).queryByText('Set status')).toBeNull();
    await user.type(within(sheet).getByRole('textbox', { name: 'Search shortcuts' }), 'zzz');
    expect(within(sheet).getByText('No shortcuts found')).toBeTruthy();
  });
});
