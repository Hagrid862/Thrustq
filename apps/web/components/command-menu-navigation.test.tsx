// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore } from '../lib/store/sidebar-fixture';
import type { SyncEngine } from '../lib/sync';
import { rememberWorkspaces } from '../lib/sync/identity-hint';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { WorkspaceCommands } from './command-menu-navigation';
import { CommandMenuProvider } from './command-menu-provider';
import { fakeEngine } from './issue-picker-testing';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: navigation.push }), usePathname: () => '/acme' }));

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));
const signOut = vi.hoisted(() => ({ start: vi.fn(async () => {}) }));
vi.mock('./use-sign-out', () => ({ useSignOut: () => ({ start: signOut.start, dialog: null }) }));

const openWorkspacePage = vi.hoisted(() => vi.fn());
vi.mock('../lib/workspace/use-workspaces', async (original) => ({
  ...(await original<typeof import('../lib/workspace/use-workspaces')>()),
  openWorkspacePage,
}));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;

function setup(userId: string, engine: SyncEngine | null = null) {
  const user = userEvent.setup();
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <CommandMenuProvider>
            <WorkspaceCommands workspace="acme" />
            <button type="button">Page</button>
          </CommandMenuProvider>
        </SyncEngineProvider>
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
    localStorage.clear();
  });

  it('switches to another workspace, and offers making one to who may (#716)', async () => {
    rememberWorkspaces({
      userId: BEN,
      workspaces: [
        { id: WORKSPACE, name: 'Acme', slug: 'acme' },
        { id: 'w2', name: 'Globex', slug: 'globex' },
      ],
      canCreate: true,
    });
    const user = setup(BEN);
    await open(user);
    expect(titles()).toContain('Create workspace');
    expect(titles()).toContain('Switch workspace…OW');
    await user.keyboard('globex');
    expect(titles()).toEqual(['Switch to Globex']);
    await user.keyboard('{Enter}');
    expect(openWorkspacePage).toHaveBeenCalledWith('/globex/my-issues');
  });

  it('opens with Create issue and the pages, Create issue showing the C of the shortcut table', async () => {
    const user = setup(BEN);
    await open(user);
    expect(titles()).toEqual([
      'Create issueC',
      'Create initiativeNeeds a connection',
      'Change theme…',
      'Sign out',
      'Go to InboxGI',
      'Go to Search',
      'Go to My issuesGM',
      'Go to Documents',
      'Go to Insights',
      'Go to Dashboard',
      'Go to Archive',
      'Go to Trash',
      'Go to Labels',
      'Go to Templates',
      'Go to team…OT',
      'Go to project…OP',
      'Go to Projects',
      'Go to Initiatives',
      'Go to Timeline',
      'Go to Members',
      'Go to Teams',
      'Go to SettingsGS',
    ]);
  });

  it('goes to a project through the step and closes the menu', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('project');
    expect(titles()).toContain('Go to project…OP');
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
    expect(titles()).toContain('Go to SettingsGS');
    await user.keyboard('ops');
    expect(titles()).toEqual(['Go to project OpsWeb']);
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('mobile');
    expect(titles()).toEqual(['Go to project MobileApps']);
  });

  it('offers an owner creating a project and a team, and a member neither', async () => {
    const owner = setup(ANA, fakeEngine().engine);
    await open(owner);
    expect(titles().slice(0, 7)).toEqual([
      'Create issueC',
      'Create project',
      'Create team',
      'Invite people',
      'Create initiative',
      'Change theme…',
      'Sign out',
    ]);
    cleanup();
    const member = setup(BEN, fakeEngine().engine);
    await open(member);
    await member.keyboard('create');
    expect(titles()).toEqual(['Create issueC', 'Create initiative']);
  });

  it.each([
    ['create team', 'Create team'],
    ['create initiative', 'New initiative'],
    ['create project', 'Create project'],
    ['invite', /^Invite people/],
  ])('opens the dialog of "%s" once the menu has closed', async (typed, name) => {
    const user = setup(ANA, fakeEngine().engine);
    await open(user);
    await user.keyboard(`${typed}{Enter}`);
    expect(await screen.findByRole('dialog', { name })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull();
  });

  // It signs out without asking, so no single word on the way to another command may reach it.
  it.each(['s', 'sign', 'out', 'log out'])('does not offer Sign out for "%s"', async (typed) => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard(typed);
    expect(titles()).not.toContain('Sign out');
  });

  it('offers Sign out for two words from the start of its title', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('sign o');
    expect(titles()).toContain('Sign out');
  });

  it('signs out from the menu', async () => {
    const user = setup(BEN);
    await open(user);
    await user.keyboard('sign out{Enter}');
    await waitFor(() => expect(signOut.start).toHaveBeenCalledTimes(1));
  });

  it('never offers a member inviting people', async () => {
    const user = setup(BEN, fakeEngine().engine);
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
