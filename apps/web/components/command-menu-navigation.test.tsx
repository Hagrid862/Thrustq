// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore } from '../lib/store/sidebar-fixture';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { WorkspaceCommands } from './command-menu-navigation';
import { CommandMenuProvider } from './command-menu-provider';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: navigation.push }), usePathname: () => '/acme' }));

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;

function setup(userId: string) {
  const user = userEvent.setup();
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <CommandMenuProvider>
          <WorkspaceCommands workspace="acme" />
          <button type="button">Page</button>
        </CommandMenuProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return user;
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};
const titles = () => screen.queryAllByRole('option').map((option) => option.textContent);

describe('WorkspaceCommands in the command menu', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('opens with Create issue and the pages, Create issue showing the C of the shortcut table', async () => {
    const user = setup(BEN);
    await open(user);
    expect(titles()).toEqual([
      'Create issueC',
      'Go to Inbox',
      'Go to My issues',
      'Go to team…',
      'Go to project…',
      'Go to Members',
    ]);
  });

  it('goes to a project through the step and closes the menu', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('project');
    expect(titles()).toContain('Go to project…');
    await user.keyboard('{Enter}');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: /, back$/ }).textContent).toBe(
      'Go to project',
    );
    expect(titles()).toEqual(['TriageWeb', 'SecurityWeb', 'WebsiteWeb']);
    await user.keyboard('sec{Enter}');
    expect(navigation.push).toHaveBeenCalledWith('/acme/project/SEC');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('finds a team or project by name from the first level', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('web');
    // Projects of the team match by their team's name too, after the team itself.
    expect(titles()).toEqual([
      'Go to team Web',
      'Go to project WebsiteWeb',
      'Go to project TriageWeb',
      'Go to project SecurityWeb',
    ]);
    await user.keyboard('{Enter}');
    expect(navigation.push).toHaveBeenCalledWith(expect.stringMatching(/^\/acme\/team\/[0-9a-f-]{36}$/));
  });

  it('lists only what the person can see: a member never gets a private project they are not in', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('ops');
    expect(screen.getByText('No results')).toBeTruthy();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('mobile');
    expect(screen.getByText('No results')).toBeTruthy();
  });

  it('gives an owner every team and project, and Settings', async () => {
    const user = setup(ANA);
    await open(user);
    expect(titles()).toContain('Go to Settings');
    await user.keyboard('ops');
    expect(titles()).toEqual(['Go to project OpsWeb']);
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('mobile');
    expect(titles()).toEqual(['Go to project MobileApps']);
  });

  it('never lists inviting people', async () => {
    const user = setup(ANA);
    await open(user);
    await user.keyboard('invite');
    expect(screen.getByText('No results')).toBeTruthy();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('add member');
    expect(screen.getByText('No results')).toBeTruthy();
  });

  it('opens the create issue form once the menu has closed', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(createIssue.open).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
