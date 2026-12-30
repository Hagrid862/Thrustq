// @vitest-environment jsdom
import { Sidebar as LurtSidebar } from '@lurtia/lurt';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, startTransition, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notification, preference } from '../lib/inbox/inbox-fixture';
import { id, rows } from '../lib/local-db/testing';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { cyclePagesRows, cyclePagesStore, NOW } from '../lib/store/cycle-pages-fixture';
import { StoreProvider } from '../lib/store/hooks';
import { LOGIN, listStore, OPS_TASK } from '../lib/store/list-fixture';
import { ANA, BEN, CAL, OTHER_TEAM, sidebarRows, sidebarStore, TEAM, WEBSITE } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import { rememberWorkspaces } from '../lib/sync/identity-hint';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { description } from '../lib/testing/description';
import { setViewportWidth } from '../lib/testing/viewport';
import { AppShell } from './app-shell';
import { IssueJumpCommands } from './command-menu-issues';
import { CommandMenuProvider } from './command-menu-provider';
import { CreateIssueProvider } from './create-issue-provider';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { Sidebar as SidebarContents } from './sidebar';
import { currentItem } from './sidebar-item';
import { SidebarLandmark } from './sidebar-landmark';

const openWorkspacePage = vi.hoisted(() => vi.fn());
const readUnread = vi.hoisted(() => vi.fn(async () => new Map<string, number>()));
vi.mock('../lib/workspace/unread', () => ({ readUnread }));
vi.mock('../lib/workspace/use-workspaces', async (original) => ({
  ...(await original<typeof import('../lib/workspace/use-workspaces')>()),
  openWorkspacePage,
}));

const navigation = vi.hoisted(() => ({ pathname: '/acme/my-issues', push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: navigation.push }),
}));

const signOut = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('./use-sign-out', () => ({ useSignOut: () => ({ start: signOut, dialog: null }) }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;

const online: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };

/** The contents in the frame `SidebarDock` gives them. */
function Sidebar({ workspace }: { workspace: string }) {
  return (
    <LurtSidebar role="none" variant="docked" value={currentItem}>
      <SidebarLandmark>
        <SidebarContents workspace={workspace} />
      </SidebarLandmark>
    </LurtSidebar>
  );
}

/** A running engine that answers `team.create` with `outcome`, in the status given. */
function fakeEngine(status: SyncStatus = online, outcome: object = { status: 'applied', result: {} }) {
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(outcome) }));
  return { mutate, pull: vi.fn(async () => {}), getStatus: () => status, subscribeStatus: () => () => {} };
}

function Providers({
  store,
  userId,
  engine,
  children,
}: {
  store: Store;
  userId: string;
  engine?: ReturnType<typeof fakeEngine>;
  children: ReactNode;
}) {
  return (
    <StoreProvider store={store}>
      <SyncEngineProvider value={(engine ?? null) as never}>
        <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>{children}</SyncIdentityProvider>
      </SyncEngineProvider>
    </StoreProvider>
  );
}

function renderSidebar(userId: string, store = sidebarStore(), engine?: ReturnType<typeof fakeEngine>) {
  const user = userEvent.setup();
  render(
    <Providers store={store} userId={userId} engine={engine}>
      <Sidebar workspace="acme" />
    </Providers>,
  );
  return { user, nav: screen.getByRole('navigation', { name: 'Sidebar' }) };
}

/** What a row says: its text without the drawn parts (a project's prefix, shown as icons only). */
function said(element: Element) {
  const copy = element.cloneNode(true) as Element;
  for (const drawn of copy.querySelectorAll('[aria-hidden="true"], [hidden]')) drawn.remove();
  return element.getAttribute('aria-label') ?? copy.textContent ?? '';
}

const labels = (list: HTMLElement) => within(list).getAllByRole('link').map(said);

describe('Sidebar', () => {
  beforeEach(() => {
    navigation.pathname = '/acme/my-issues';
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    setSingleKeyShortcuts(true);
  });

  it('is the navigation landmark with the frame of the sidebar, named by the workspace', () => {
    const { nav } = renderSidebar(BEN);
    expect(within(nav).getByRole('button', { name: 'Acme' })).toBeDefined();
    expect(within(nav).getByRole('button', { name: 'Create issue' }).getAttribute('aria-keyshortcuts')).toBe('C');
    expect(within(nav).getByRole('button', { name: /^Search issues…/ })).toBeDefined();
    expect(within(nav).getByRole('list', { name: 'Web' })).toBeDefined();
  });

  it('opens the create issue form from the Create issue button', async () => {
    const user = userEvent.setup();
    render(
      <Providers store={sidebarStore()} userId={BEN} engine={fakeEngine()}>
        <CreateIssueProvider workspace="acme">
          <Sidebar workspace="acme" />
        </CreateIssueProvider>
      </Providers>,
    );
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    expect(await screen.findByRole('dialog', { name: 'Create issue' })).toBeDefined();
  });

  it('links My issues in the workspace and marks it on its page', () => {
    renderSidebar(BEN);
    const link = screen.getByRole('link', { name: 'My issues' });
    expect(link.getAttribute('href')).toBe('/acme/my-issues');
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  describe('Inbox (#436)', () => {
    // The list fixture adds issues to the sidebar's workspace: a notification is about one.
    const withNotifications = (...list: ReturnType<typeof notification>[]) => listStore({ notification: list });

    it('links Inbox above My issues and marks it on its page', () => {
      navigation.pathname = '/acme/inbox';
      renderSidebar(BEN);
      const link = screen.getByRole('link', { name: 'Inbox' });
      expect(link.getAttribute('href')).toBe('/acme/inbox');
      expect(link.getAttribute('aria-current')).toBe('page');
      expect(screen.getByRole('link', { name: 'My issues' }).getAttribute('aria-current')).toBeNull();
      const links = screen.getAllByRole('link').map((item) => item.textContent);
      expect(links.indexOf('Inbox')).toBeLessThan(links.indexOf('My issues'));
    });

    it('shows the count of the person’s unread notifications, named "Inbox, 2 unread"', () => {
      renderSidebar(
        BEN,
        withNotifications(
          notification(id('f1'), LOGIN),
          notification(id('f2'), LOGIN),
          notification(id('f3'), LOGIN, { read_at: '2026-12-09T09:00:00.000Z' }),
          notification(id('f4'), LOGIN, { user_id: ANA }),
        ),
      );
      const link = screen.getByRole('link', { name: 'Inbox, 2 unread' });
      expect(link.textContent).toBe('Inbox2, 2 unread');
      expect(within(link).getByText('2').getAttribute('aria-hidden')).toBe('true');
    });

    it('counts only what the Inbox shows: not a type with its in-app switch off, not an issue the person can’t see', () => {
      const store = withNotifications(
        notification(id('f1'), LOGIN),
        notification(id('f2'), LOGIN, { type: 'assigned' }),
        notification(id('f3'), OPS_TASK),
      );
      store.batch((tx) =>
        tx.putConfirmed('notification_preference', preference(id('p1'), 'assigned', { in_app: false, email: true })),
      );
      renderSidebar(BEN, store);
      expect(screen.getByRole('link', { name: 'Inbox, 1 unread' })).toBeTruthy();
    });

    it('shows nothing when everything is read, and follows the store', () => {
      const store = withNotifications(notification(id('f1'), LOGIN));
      renderSidebar(BEN, store);
      expect(screen.getByRole('link', { name: 'Inbox, 1 unread' })).toBeTruthy();
      act(() =>
        store.batch((tx) =>
          tx.putConfirmed('notification', notification(id('f1'), LOGIN, { read_at: '2026-12-09T09:00:00.000Z' })),
        ),
      );
      expect(screen.getByRole('link', { name: 'Inbox' }).textContent).toBe('Inbox');
    });
  });

  describe('new assignments (F16, D24)', () => {
    const marker = (markerId: string, issueId: string, userId: string, seen = false) => ({
      ...rows.marker(markerId, issueId),
      user_id: userId,
      assignment_seen_at: seen ? '2026-12-09T09:00:00.000Z' : null,
    });
    const withMarkers = (...list: ReturnType<typeof marker>[]) => {
      const store = sidebarStore();
      store.batch((tx) => tx.replaceConfirmed({ ...sidebarRows, assignment_marker: list }));
      return store;
    };

    it('shows the count of the person’s unseen markers next to My issues, named "My issues, 2 new"', () => {
      renderSidebar(
        BEN,
        withMarkers(
          marker(id('e1'), id('d1'), BEN),
          marker(id('e2'), id('d2'), BEN),
          marker(id('e3'), id('d3'), BEN, true),
          marker(id('e4'), id('d4'), ANA),
        ),
      );
      const link = screen.getByRole('link', { name: 'My issues, 2 new' });
      expect(link.textContent).toBe('My issues2, 2 new');
      expect(within(link).getByText('2').getAttribute('aria-hidden')).toBe('true');
    });

    it('shows nothing when everything is seen', () => {
      renderSidebar(BEN, withMarkers(marker(id('e1'), id('d1'), BEN, true)));
      expect(screen.getByRole('link', { name: 'My issues' }).textContent).toBe('My issues');
    });

    it('follows the store: the count goes when a marker is seen', () => {
      const store = withMarkers(marker(id('e1'), id('d1'), BEN));
      renderSidebar(BEN, store);
      expect(screen.getByRole('link', { name: 'My issues, 1 new' })).toBeTruthy();
      act(() => store.batch((tx) => tx.putConfirmed('assignment_marker', marker(id('e1'), id('d1'), BEN, true))));
      expect(screen.getByRole('link', { name: 'My issues' })).toBeTruthy();
    });
  });

  describe('saved views', () => {
    const view = (viewId: string, name: string, userId = BEN) => ({
      id: viewId,
      user_id: userId,
      workspace_id: WORKSPACE,
      name,
      scope: 'my_issues' as const,
      project_id: null,
      team_id: null,
      shared_with_team_id: null,
      filters: {},
      layout: 'list' as const,
      display: null,
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    });

    it('has no section until a view exists', () => {
      renderSidebar(BEN);
      expect(screen.queryByRole('list', { name: 'Saved views' })).toBeNull();
    });

    it('lists the person’s views by name under "Saved views", each linking to its page', () => {
      const v2 = id('f2');
      const store = sidebarStore({
        saved_view: [view(id('f1'), 'Urgent bugs'), view(v2, 'Alpha'), view(id('f3'), 'Ana only', ANA)],
      });
      renderSidebar(BEN, store);
      const section = screen.getByRole('list', { name: 'Saved views' });
      expect(labels(section)).toEqual(['Alpha', 'Urgent bugs']);
      expect(within(section).getByRole('link', { name: 'Alpha' }).getAttribute('href')).toBe(`/acme/views/${v2}`);
      expect(screen.queryByRole('link', { name: 'Ana only' })).toBeNull();
    });

    // An `sr-only` text is absolutely positioned: a scroll box that isn't positioned doesn't clip it, and it stretches
    // the whole document, which then scrolls the app off the screen. jsdom lays nothing out, so this holds the classes.
    it('scrolls all the rows in one positioned box, so no screen-reader text leaves it (#589)', () => {
      const { nav } = renderSidebar(
        BEN,
        sidebarStore({ saved_view: [{ ...view(id('f1'), 'Shared'), shared_with_team_id: TEAM, user_id: ANA }] }),
      );
      const box = screen.getByRole('list', { name: 'Team views' }).closest('nav') as HTMLElement;
      expect(nav.contains(box)).toBe(true);
      expect(box.contains(screen.getByRole('list', { name: 'Web' }))).toBe(true);
      expect(box.querySelector('.sr-only')).not.toBeNull();
      expect(box.classList.contains('relative')).toBe(true);
      expect(box.contains(screen.getByRole('button', { name: 'Create issue' }))).toBe(false);
    });

    it('keeps a view shared with a team out of "Saved views": it is under "Team views"', () => {
      const store = sidebarStore({
        saved_view: [view(id('f1'), 'Mine'), { ...view(id('f2'), 'Shared by me'), shared_with_team_id: TEAM }],
      });
      renderSidebar(BEN, store);
      expect(labels(screen.getByRole('list', { name: 'Saved views' }))).toEqual(['Mine']);
    });

    it('marks the view being shown', () => {
      const viewId = id('f1');
      navigation.pathname = `/acme/views/${viewId}`;
      renderSidebar(BEN, sidebarStore({ saved_view: [view(viewId, 'Urgent bugs')] }));
      expect(screen.getByRole('link', { name: 'Urgent bugs' }).getAttribute('aria-current')).toBe('page');
      expect(screen.getByRole('link', { name: 'My issues' }).getAttribute('aria-current')).toBeNull();
    });
  });

  // Views shared with a team (P5, #444).
  describe('team views', () => {
    const shared = (viewId: string, name: string, teamId: string, userId = ANA, overrides = {}) => ({
      id: viewId,
      user_id: userId,
      workspace_id: WORKSPACE,
      name,
      scope: 'team' as const,
      project_id: null,
      team_id: teamId,
      shared_with_team_id: teamId,
      filters: {},
      layout: 'list' as const,
      display: null,
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
      ...overrides,
    });

    it('has no section until a view is shared', () => {
      renderSidebar(BEN);
      expect(screen.queryByRole('list', { name: 'Team views' })).toBeNull();
    });

    it('lists the views shared with the person’s teams by name with the team, each linking to its page', () => {
      const store = sidebarStore({
        saved_view: [
          shared(id('f1'), 'Urgent bugs', TEAM),
          shared(id('f2'), 'Alpha', TEAM, BEN),
          // A team Ben is not in: he is never sent it, and the copy shows none if it were there.
          shared(id('f3'), 'Apps only', OTHER_TEAM),
        ],
      });
      renderSidebar(BEN, store);
      const section = screen.getByRole('list', { name: 'Team views' });
      expect(labels(section)).toEqual(['Alpha, Web', 'Urgent bugs, Web']);
      expect(
        within(section)
          .getByRole('link', { name: /^Alpha\b.*Web$/ })
          .getAttribute('href'),
      ).toBe(`/acme/views/${id('f2')}`);
      expect(screen.queryByRole('link', { name: /Apps only/ })).toBeNull();
      // The person's own shared view is here, not under Saved views.
      expect(screen.queryByRole('list', { name: 'Saved views' })).toBeNull();
    });

    it('lists the views of every team for an owner of the workspace', () => {
      const store = sidebarStore({
        saved_view: [shared(id('f1'), 'Web view', TEAM, BEN), shared(id('f3'), 'Apps view', OTHER_TEAM, CAL)],
      });
      renderSidebar(ANA, store);
      expect(labels(screen.getByRole('list', { name: 'Team views' }))).toEqual(['Apps view, Apps', 'Web view, Web']);
    });

    it('leaves out the view of a project the person cannot see', () => {
      const secret = sidebarRows.project.find((project) => project.access === 'private' && project.prefix === 'OPS');
      const store = sidebarStore({
        saved_view: [
          shared(id('f1'), 'Ops view', TEAM, ANA, { scope: 'project', team_id: null, project_id: secret?.id }),
          shared(id('f2'), 'Open view', TEAM),
        ],
      });
      renderSidebar(BEN, store);
      expect(labels(screen.getByRole('list', { name: 'Team views' }))).toEqual(['Open view, Web']);
    });

    it('marks the view being shown', () => {
      const viewId = id('f1');
      navigation.pathname = `/acme/views/${viewId}`;
      renderSidebar(BEN, sidebarStore({ saved_view: [shared(viewId, 'Urgent bugs', TEAM)] }));
      expect(screen.getByRole('link', { name: /^Urgent bugs\b.*Web$/ }).getAttribute('aria-current')).toBe('page');
    });
  });

  describe('teams and projects', () => {
    it('lists the team with the projects the person can see, Triage first', () => {
      renderSidebar(BEN);
      const web = screen.getByRole('list', { name: 'Web' });
      expect(labels(web)).toEqual(['Triage', 'Security, private', 'Website']);
      expect(screen.getByRole('link', { name: 'Web' }).getAttribute('href')).toBe(`/acme/team/${id('b1')}`);
      const hrefs = within(web)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'));
      expect(hrefs).toEqual(['/acme/project/WEB', '/acme/project/SEC', '/acme/project/SITE']);
    });

    it('never shows a private project the person is not in, nor an archived one', () => {
      renderSidebar(BEN);
      expect(screen.queryByRole('link', { name: /Ops/ })).toBeNull();
      expect(screen.queryByRole('link', { name: /Old/ })).toBeNull();
    });

    it('does not show a team the person is not in', () => {
      renderSidebar(BEN);
      expect(screen.queryByRole('list', { name: 'Apps' })).toBeNull();
    });

    it('shows an owner every team and private project, still without archived ones', () => {
      renderSidebar(ANA);
      expect(labels(screen.getByRole('list', { name: 'Web' }))).toEqual([
        'Triage',
        'Project settings of Triage',
        'Ops, private',
        'Project settings of Ops',
        'Security, private',
        'Project settings of Security',
        'Website',
        'Project settings of Website',
      ]);
      expect(labels(screen.getByRole('list', { name: 'Apps' }))).toEqual(['Mobile', 'Project settings of Mobile']);
      expect(screen.queryByRole('link', { name: /Old/ })).toBeNull();
    });

    it('links each team to its settings page for an owner only', () => {
      renderSidebar(ANA);
      expect(screen.getByRole('link', { name: 'Settings of Web' }).getAttribute('href')).toBe(
        `/acme/settings/teams/${TEAM}`,
      );
      cleanup();
      renderSidebar(BEN);
      expect(screen.queryByRole('link', { name: /^Settings of/ })).toBeNull();
    });

    it('links each project to its settings page for an owner only', () => {
      renderSidebar(ANA);
      expect(screen.getByRole('link', { name: 'Project settings of Website' }).getAttribute('href')).toBe(
        '/acme/project/SITE/settings',
      );
      cleanup();
      renderSidebar(BEN);
      expect(screen.queryByRole('link', { name: /^Project settings of/ })).toBeNull();
    });

    it('keeps a team whose projects are all hidden, with a quiet line', () => {
      // Ben is in Apps too, whose only project is a private one he isn't in.
      const store = sidebarStore();
      store.batch((tx) => {
        tx.putConfirmed('team_member', {
          id: id('b9'),
          team_id: OTHER_TEAM,
          user_id: BEN,
          created_at: '2026-12-08T09:00:00.000Z',
        });
        const mobile = sidebarRows.project.find((project) => project.team_id === OTHER_TEAM);
        if (mobile) tx.putConfirmed('project', { ...mobile, access: 'private' });
      });
      renderSidebar(BEN, store);
      const apps = screen.getByRole('list', { name: 'Apps' });
      expect(screen.getByRole('link', { name: 'Apps' })).toBeDefined();
      expect(within(apps).getByText('No projects you can see')).toBeDefined();
      expect(within(apps).queryByRole('link', { name: /Mobile/ })).toBeNull();
    });

    it('selects the open project, also on its overview', () => {
      navigation.pathname = '/acme/project/SEC/overview';
      renderSidebar(BEN);
      expect(screen.getByRole('link', { name: 'Security, private' }).getAttribute('aria-current')).toBe('page');
      expect(screen.getByRole('link', { name: 'My issues' }).getAttribute('aria-current')).toBeNull();
    });

    it('lists no teams for someone who is no longer a member, and while no copy is open', () => {
      renderSidebar(CAL);
      expect(screen.queryByRole('list', { name: 'Web' })).toBeNull();
      cleanup();
      render(
        <StoreProvider store={sidebarStore()}>
          <Sidebar workspace="acme" />
        </StoreProvider>,
      );
      expect(screen.queryByRole('list', { name: 'Web' })).toBeNull();
      // The address stands in for the workspace name until its row is known.
      expect(screen.getByRole('button', { name: 'acme' })).toBeDefined();
    });

    it('updates when the local copy changes', async () => {
      const store = sidebarStore();
      renderSidebar(BEN, store);
      expect(screen.getByRole('link', { name: 'Security, private' })).toBeDefined();
      store.batch((tx) => tx.deleteConfirmed('project_member', id('c11')));
      await waitFor(() => expect(screen.queryByRole('link', { name: /Security/ })).toBeNull());
    });
  });

  describe('Invite people', () => {
    it('is at the bottom for an owner only', () => {
      renderSidebar(ANA);
      expect(screen.getByRole('button', { name: 'Invite people' })).toBeDefined();
      cleanup();
      renderSidebar(BEN);
      expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull();
    });

    const invite = async (pathname: string, engine = fakeEngine()) => {
      navigation.pathname = pathname;
      const { user } = renderSidebar(ANA, sidebarStore(), engine);
      await user.click(screen.getByRole('button', { name: 'Invite people' }));
      return user;
    };

    it('opens the dialog for the workspace from a page that is neither a team nor a project', async () => {
      await invite('/acme/my-issues');
      expect(await screen.findByRole('dialog', { name: 'Invite people to Acme' })).toBeDefined();
    });

    it('opens it for the team on its page', async () => {
      await invite(`/acme/team/${TEAM}`);
      expect(await screen.findByRole('dialog', { name: 'Invite people to Web' })).toBeDefined();
    });

    it('opens it for the project on its page', async () => {
      await invite('/acme/project/SITE');
      expect(await screen.findByRole('dialog', { name: 'Invite people to Website' })).toBeDefined();
    });

    it('falls back to the workspace for a team or project the copy does not have', async () => {
      await invite('/acme/project/NOPE');
      expect(await screen.findByRole('dialog', { name: 'Invite people to Acme' })).toBeDefined();
    });

    it('returns focus to the row when the dialog closes', async () => {
      const user = await invite('/acme/my-issues');
      await screen.findByRole('dialog');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Invite people' }));
    });

    it('stays focusable but unavailable offline, with the reason in its description, and opens nothing', async () => {
      const { user } = renderSidebar(ANA, sidebarStore(), fakeEngine({ ...online, state: 'offline' }));
      const button = screen.getByRole('button', { name: 'Invite people' });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect((button as HTMLButtonElement).disabled).toBe(false);
      expect(description(button)).toBe('Needs a connection');
      await user.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('is available with a connection', () => {
      renderSidebar(ANA, sidebarStore(), fakeEngine());
      expect(screen.getByRole('button', { name: 'Invite people' }).getAttribute('aria-disabled')).toBeNull();
    });
  });

  describe('workspace menu', () => {
    const open = async (userId: string) => {
      const { user, nav } = renderSidebar(userId);
      await user.click(within(nav).getByRole('button', { name: 'Acme' }));
      return { user, menu: await screen.findByRole('menu', { name: 'Workspace menu' }) };
    };

    describe('switching workspaces (#716)', () => {
      const acme = { id: WORKSPACE, name: 'Acme', slug: 'acme' };
      const globex = { id: id('998'), name: 'Globex', slug: 'globex' };
      afterEach(() => localStorage.clear());

      it('offers the workspaces of the person, the open one checked, and opens another', async () => {
        rememberWorkspaces({ userId: ANA, workspaces: [acme, globex], canCreate: false });
        const { user, menu } = await open(ANA);
        const choices = within(menu).getAllByRole('menuitemradio');
        expect(choices.map((item) => [item.textContent, item.getAttribute('aria-checked')])).toEqual([
          ['Acme', 'true'],
          ['Globex', 'false'],
        ]);
        expect(within(menu).queryByRole('menuitem', { name: 'Create workspace' })).toBeNull();
        await user.click(within(menu).getByRole('menuitemradio', { name: 'Globex' }));
        expect(openWorkspacePage).toHaveBeenCalledWith('/globex/my-issues');
      });

      it('counts the unread of the other workspaces when the menu opens, not of the open one', async () => {
        readUnread.mockResolvedValueOnce(
          new Map([
            [acme.id, 5],
            [globex.id, 3],
          ]),
        );
        rememberWorkspaces({ userId: ANA, workspaces: [acme, globex], canCreate: false });
        const { menu } = await open(ANA);
        expect(await within(menu).findByRole('menuitemradio', { name: /^Globex.*3 unread$/ })).toBeDefined();
        expect(within(menu).getByRole('menuitemradio', { name: 'Acme' })).toBeDefined();
      });

      it('offers Create workspace to someone who may make one', async () => {
        rememberWorkspaces({ userId: ANA, workspaces: [acme], canCreate: true });
        const { user, menu } = await open(ANA);
        await user.click(within(menu).getByRole('menuitem', { name: 'Create workspace' }));
        expect(openWorkspacePage).toHaveBeenCalledWith('/?new-workspace');
      });

      it('says nothing of workspaces to someone who has just this one and may make none', async () => {
        rememberWorkspaces({ userId: ANA, workspaces: [acme], canCreate: false });
        const { menu } = await open(ANA);
        expect(within(menu).queryAllByRole('menuitemradio')).toEqual([]);
        expect(within(menu).queryByRole('menuitem', { name: 'Create workspace' })).toBeNull();
      });
    });

    it.each([
      ['an owner', ANA],
      ['a member', BEN],
    ])('offers %s Settings, and Sign out last', async (_who, userId) => {
      const { menu } = await open(userId);
      const items = within(menu).getAllByRole('menuitem');
      expect(items.map((item) => item.textContent)).toEqual(['Settings', 'Sign out']);
    });

    it('opens the person’s own settings for a member, who runs no workspace', async () => {
      const { user, menu } = await open(BEN);
      await user.click(within(menu).getByRole('menuitem', { name: 'Settings' }));
      expect(navigation.push).toHaveBeenCalledWith('/acme/settings/profile');
    });

    it('opens the settings page for an owner', async () => {
      const { user, menu } = await open(ANA);
      await user.click(within(menu).getByRole('menuitem', { name: 'Settings' }));
      expect(navigation.push).toHaveBeenCalledWith('/acme/settings');
    });

    it('offers no key that does nothing: `C` goes from its row with the single-key shortcuts', () => {
      renderSidebar(BEN);
      const create = screen.getByRole('button', { name: 'Create issue' });
      act(() => setSingleKeyShortcuts(false));
      expect(create.getAttribute('aria-keyshortcuts')).toBeNull();
      act(() => setSingleKeyShortcuts(true));
      expect(create.getAttribute('aria-keyshortcuts')).toBe('C');
    });

    it('signs out from the menu, and the sidebar has no separate Sign out entry', async () => {
      expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
      const { user, menu } = await open(BEN);
      await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
      expect(signOut).toHaveBeenCalledOnce();
    });
  });

  describe('keyboard', () => {
    it('reaches every row with Tab, in visual order', async () => {
      const { user, nav } = renderSidebar(ANA);
      const order: string[] = [];
      await user.tab();
      while (nav.contains(document.activeElement) && order.length < 30) {
        const el = document.activeElement as HTMLElement;
        order.push(said(el));
        await user.tab();
      }
      // The workspace button reads its name alone: CSS draws the avatar's initial.
      expect(order.map((text) => text.replace(/\s*(⌘|\/|C)$/, '').trim())).toEqual([
        'Acme',
        'Create issue',
        'Search issues…',
        'Inbox',
        'My issues',
        'Projects',
        'Initiatives',
        'Documents',
        'Insights',
        'Archive',
        'Apps',
        'Create project in Apps',
        'Settings of Apps',
        'Mobile',
        'Project settings of Mobile',
        'Web',
        'Create project in Web',
        'Settings of Web',
        'Triage',
        'Project settings of Triage',
        'Ops, private',
        'Project settings of Ops',
        'Security, private',
        'Project settings of Security',
        'Website',
        'Project settings of Website',
        'Create team',
        'Invite people',
        'Your profile, Anaana@example.com',
      ]);
    });

    it('opens the workspace menu with Enter, moves with the arrows and returns focus on Escape', async () => {
      const { user, nav } = renderSidebar(ANA);
      const trigger = within(nav).getByRole('button', { name: 'Acme' });
      trigger.focus();
      await user.keyboard('{Enter}');
      const menu = await screen.findByRole('menu', { name: 'Workspace menu' });
      await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
      expect(document.activeElement?.textContent).toBe('Settings');
      await user.keyboard('{ArrowDown}');
      expect(document.activeElement?.textContent).toBe('Sign out');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      expect(document.activeElement).toBe(trigger);
    });
  });
});

describe('Sidebar, cycles (#427)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    navigation.pathname = '/acme/my-issues';
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('lists "Current cycle" and "Cycles" under a team with cycles on, between the team and its projects', () => {
    renderSidebar(BEN, cyclePagesStore());
    const web = screen.getByRole('list', { name: 'Web' });
    expect(labels(web)).toEqual(['Current cycle', 'Cycles', 'Triage', 'Security, private', 'Website']);
    const hrefs = within(web)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(hrefs.slice(0, 2)).toEqual([`/acme/team/${TEAM}/cycle/2`, `/acme/team/${TEAM}/cycles`]);
    // Apps has cycles off.
    expect(screen.queryByRole('list', { name: 'Apps' })).toBeNull();
  });

  it('has neither entry for a team with cycles off', () => {
    renderSidebar(BEN);
    expect(screen.queryByRole('link', { name: 'Current cycle' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Cycles' })).toBeNull();
  });

  it('marks the page being shown', () => {
    navigation.pathname = `/acme/team/${TEAM}/cycle/2`;
    renderSidebar(BEN, cyclePagesStore());
    expect(screen.getByRole('link', { name: 'Current cycle' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Cycles' }).getAttribute('aria-current')).toBeNull();
    cleanup();
    navigation.pathname = `/acme/team/${TEAM}/cycles`;
    renderSidebar(BEN, cyclePagesStore());
    expect(screen.getByRole('link', { name: 'Cycles' }).getAttribute('aria-current')).toBe('page');
    cleanup();
    // A cycle that is not the running one belongs to the list.
    navigation.pathname = `/acme/team/${TEAM}/cycle/1`;
    renderSidebar(BEN, cyclePagesStore());
    expect(screen.getByRole('link', { name: 'Cycles' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Current cycle' }).getAttribute('aria-current')).toBeNull();
  });

  it('leaves "Current cycle" out on a day no cycle runs, and keeps "Cycles"', () => {
    vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'));
    const gap = cyclePagesStore({ cycle: [{ ...cyclePagesRows.cycle[2], starts_on: '2026-12-28' } as never] });
    renderSidebar(BEN, gap);
    expect(screen.queryByRole('link', { name: 'Current cycle' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Cycles' }).getAttribute('href')).toBe(`/acme/team/${TEAM}/cycles`);
  });
});

describe('Sidebar, create team', () => {
  beforeEach(() => {
    navigation.pathname = '/acme/my-issues';
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const plus = (nav: HTMLElement) => within(nav).queryByRole('button', { name: 'Create team' });

  it('offers it to owners only', () => {
    const owner = renderSidebar(ANA, sidebarStore(), fakeEngine());
    expect(plus(owner.nav)).not.toBeNull();
    cleanup();
    for (const person of [BEN, CAL]) {
      const { nav } = renderSidebar(person, sidebarStore(), fakeEngine());
      expect(plus(nav)).toBeNull();
      cleanup();
    }
  });

  it('shows nothing before the person is known', () => {
    render(
      <StoreProvider store={sidebarStore()}>
        <Sidebar workspace="acme" />
      </StoreProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Create team' })).toBeNull();
  });

  it('opens the dialog with the keyboard, creates the team and opens its Triage list', async () => {
    const engine = fakeEngine();
    const { user, nav } = renderSidebar(ANA, sidebarStore(), engine);
    const button = plus(nav) as HTMLElement;
    button.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Create team' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('Design');
    expect(within(dialog).getByRole('textbox', { name: 'Prefix' })).toHaveProperty('value', 'DES');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/acme/project/DES'));
    expect(engine.mutate).toHaveBeenCalledWith('team.create', expect.objectContaining({ name: 'Design' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create team' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('returns focus to its row when the dialog is cancelled with Esc', async () => {
    const { user, nav } = renderSidebar(ANA, sidebarStore(), fakeEngine());
    const button = plus(nav) as HTMLElement;
    await user.click(button);
    await screen.findByRole('dialog', { name: 'Create team' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create team' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('shows the taken-prefix error for a team named like an existing one', async () => {
    const engine = fakeEngine();
    const { user, nav } = renderSidebar(ANA, sidebarStore(), engine);
    await user.click(plus(nav) as HTMLElement);
    await user.keyboard('Web Platform');
    await user.click(screen.getByRole('button', { name: 'Create team' }));
    expect(await screen.findByText(/WEB is already used by Web\./)).toBeDefined();
    expect(engine.mutate).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('is disabled offline with the reason in its description, and opens nothing', async () => {
    const engine = fakeEngine({ ...online, state: 'offline' });
    const { user, nav } = renderSidebar(ANA, sidebarStore(), engine);
    const button = plus(nav) as HTMLElement;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.focus();
    expect(description(button)).toBe('Needs a connection');
    await user.keyboard('{Enter}');
    await user.click(button);
    expect(screen.queryByRole('dialog', { name: 'Create team' })).toBeNull();
  });

  it('is disabled until the session is confirmed, when there is no engine yet', async () => {
    const { user, nav } = renderSidebar(ANA);
    const button = plus(nav) as HTMLElement;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await user.click(button);
    expect(screen.queryByRole('dialog', { name: 'Create team' })).toBeNull();
  });
});

describe('Sidebar, create project', () => {
  beforeEach(() => {
    navigation.pathname = '/acme/my-issues';
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const plus = (nav: HTMLElement, team: string) =>
    within(nav).queryByRole('button', { name: `Create project in ${team}` });

  it('shows a "+" in each team to owners only', () => {
    const owner = renderSidebar(ANA, sidebarStore(), fakeEngine());
    expect(plus(owner.nav, 'Web')).not.toBeNull();
    expect(plus(owner.nav, 'Apps')).not.toBeNull();
    cleanup();
    for (const person of [BEN, CAL]) {
      const { nav } = renderSidebar(person, sidebarStore(), fakeEngine());
      expect(within(nav).queryByRole('button', { name: /^Create project in/ })).toBeNull();
      cleanup();
    }
  });

  it('opens the dialog with that team chosen, creates the project and opens it', async () => {
    const engine = fakeEngine();
    const { user, nav } = renderSidebar(ANA, sidebarStore(), engine);
    const button = plus(nav, 'Apps') as HTMLElement;
    button.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Create project' });
    expect(within(dialog).getByRole('combobox', { name: 'Team' }).textContent).toContain('Apps');
    await user.keyboard('Billing{Enter}');
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/acme/project/BIL'));
    expect(engine.mutate).toHaveBeenCalledWith(
      'project.create',
      expect.objectContaining({ name: 'Billing', team_id: OTHER_TEAM, access: 'public' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create project' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('returns focus to the "+" when the dialog is cancelled with Esc', async () => {
    const { user, nav } = renderSidebar(ANA, sidebarStore(), fakeEngine());
    const button = plus(nav, 'Web') as HTMLElement;
    await user.click(button);
    expect(
      within(await screen.findByRole('dialog', { name: 'Create project' })).getByRole('combobox').textContent,
    ).toContain('Web');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create project' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('is disabled offline with the reason in its tooltip, and opens nothing', async () => {
    const { user, nav } = renderSidebar(ANA, sidebarStore(), fakeEngine({ ...online, state: 'offline' }));
    const button = plus(nav, 'Web') as HTMLElement;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.focus();
    expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', 'Needs a connection');
    await user.keyboard('{Enter}');
    await user.click(button);
    expect(screen.queryByRole('dialog', { name: 'Create project' })).toBeNull();
  });
});

describe('Sidebar in the phone drawer', () => {
  afterEach(cleanup);

  it('shows the same teams and projects, and still hides what the person can not see', async () => {
    setViewportWidth(600);
    const user = userEvent.setup();
    render(
      <Providers store={sidebarStore()} userId={BEN}>
        <AppShell sidebar={<SidebarContents workspace="acme" />}>
          <ShellHeader title="My issues" />
          <ShellContent>List</ShellContent>
        </AppShell>
      </Providers>,
    );
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Sidebar' });
    const web = within(drawer).getByRole('list', { name: 'Web' });
    expect(labels(web)).toEqual(['Triage', 'Security, private', 'Website']);
    expect(within(drawer).queryByRole('link', { name: /Ops/ })).toBeNull();
    expect(within(drawer).getByRole('button', { name: 'Acme' })).toBeDefined();
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
  });

  it('closes the drawer once a team is created from it, and opens the team', async () => {
    setViewportWidth(600);
    const user = userEvent.setup();
    render(
      <Providers store={sidebarStore()} userId={ANA} engine={fakeEngine()}>
        <AppShell sidebar={<SidebarContents workspace="acme" />}>
          <ShellHeader title="My issues" />
          <ShellContent>List</ShellContent>
        </AppShell>
      </Providers>,
    );
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Sidebar' });
    await user.click(within(drawer).getByRole('button', { name: 'Create team' }));
    await screen.findByRole('dialog', { name: 'Create team' });
    await user.keyboard('Design{Enter}');
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/acme/project/DES'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sidebar' })).toBeNull());
  });

  it('opens the issue search from "Search issues…" and closes the drawer, as `/` does', async () => {
    setViewportWidth(600);
    const user = userEvent.setup();
    render(
      <Providers store={sidebarStore()} userId={BEN}>
        <CommandMenuProvider>
          <IssueJumpCommands workspace="acme" />
          <AppShell sidebar={<SidebarContents workspace="acme" />}>
            <ShellHeader title="My issues" />
            <ShellContent>List</ShellContent>
          </AppShell>
        </CommandMenuProvider>
      </Providers>,
    );
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Sidebar' });
    await user.click(within(drawer).getByRole('button', { name: /^Search issues…/ }));
    const menu = await screen.findByRole('dialog', { name: 'Command menu' });
    expect(within(menu).getByRole('combobox', { name: /Search issues/ })).toBeDefined();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sidebar' })).toBeNull());
  });

  it('does nothing from "Search issues…" without a command menu around it', async () => {
    const user = userEvent.setup();
    const { nav } = renderSidebar(BEN);
    await user.click(within(nav).getByRole('button', { name: /^Search issues…/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Sidebar, one current row', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const DOCUMENT = id('e1');
  const INITIATIVE = id('e2');
  const favorite = (n: number, targetId: string, kind: 'project' | 'document' | 'initiative') => ({
    ...rows.favorite(id(`f${n}`), targetId, { kind, position: n }),
    user_id: BEN,
  });
  const store = () =>
    sidebarStore({
      document: [rows.document(DOCUMENT, { title: 'Spec' })],
      initiative: [
        {
          id: INITIATIVE,
          workspace_id: WORKSPACE,
          name: 'Launch',
          description: '',
          icon: null,
          color: null,
          status: 'active',
          owner_id: null,
          creator_id: BEN,
          parent_id: null,
          target_date: null,
          created_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-01T00:00:00.000Z',
        },
      ],
      favorite: [
        favorite(1, DOCUMENT, 'document'),
        favorite(2, INITIATIVE, 'initiative'),
        favorite(3, WEBSITE, 'project'),
      ],
    });

  /** The words of every row that is current, or colored as if it were. */
  const current = (nav: HTMLElement) =>
    within(nav)
      .getAllByRole('link')
      .filter((link) => link.hasAttribute('aria-current') || link.classList.contains('text-accent'))
      .map(said);

  it.each([
    ['a favorite document, under Documents', `/acme/documents/${DOCUMENT}`, 'Spec'],
    ['a favorite initiative, under Initiatives', `/acme/initiative/${INITIATIVE}`, 'Launch'],
    ['a favorite project, also in its team', '/acme/project/SITE', 'Website'],
    ['a favorite project’s overview', '/acme/project/SITE/overview', 'Website'],
  ])('is the favorite: %s', (_, pathname, label) => {
    navigation.pathname = pathname;
    const { nav } = renderSidebar(BEN, store());
    expect(current(nav)).toEqual([label]);
    const list = within(nav).getByRole('list', { name: 'Favorites' });
    expect(within(list).getByRole('link', { current: 'page' })).toBeDefined();
  });

  it('is the section again on a page that is no favorite', () => {
    navigation.pathname = `/acme/documents/${id('e3')}`;
    const { nav } = renderSidebar(BEN, store());
    expect(current(nav)).toEqual(['Documents']);
  });
});

describe('Sidebar, roles and sub-teams (#715)', () => {
  beforeEach(() => {
    navigation.pathname = '/acme/my-issues';
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const admin = () =>
    sidebarStore({
      workspace_member: sidebarRows.workspace_member.map((row) =>
        row.user_id === BEN ? { ...row, role: 'admin' as const } : row,
      ),
    });

  it('gives an admin what an owner has for teams, without the owners’ pages', async () => {
    const { user, nav } = renderSidebar(BEN, admin(), fakeEngine());
    expect(within(nav).getByRole('button', { name: 'Create team' })).toBeDefined();
    expect(within(nav).getByRole('link', { name: 'Settings of Web' })).toBeDefined();
    await user.click(within(nav).getByRole('button', { name: 'Acme' }));
    const menu = await screen.findByRole('menu', { name: 'Workspace menu' });
    await user.click(within(menu).getByRole('menuitem', { name: 'Settings' }));
    expect(navigation.push).toHaveBeenCalledWith('/acme/settings');
  });

  it('indents a sub-team under its parent', () => {
    const [web, apps] = sidebarRows.team as [(typeof sidebarRows.team)[number], (typeof sidebarRows.team)[number]];
    renderSidebar(ANA, sidebarStore({ team: [{ ...web, parent_id: OTHER_TEAM }, apps] }));
    const lists = screen
      .getAllByRole('list')
      .map((list) => document.getElementById(list.getAttribute('aria-labelledby') ?? '')?.textContent);
    expect(lists.filter((name) => name === 'Apps' || name === 'Web, sub-team')).toEqual(['Apps', 'Web, sub-team']);
  });

  it('offers to browse teams only when there is a public one to join', () => {
    renderSidebar(BEN);
    expect(screen.queryByRole('link', { name: 'Browse teams' })).toBeNull();
    cleanup();
    const [web, apps] = sidebarRows.team as [(typeof sidebarRows.team)[number], (typeof sidebarRows.team)[number]];
    renderSidebar(BEN, sidebarStore({ team: [web, { ...apps, access: 'public' as const }] }));
    expect(screen.getByRole('link', { name: 'Browse teams' }).getAttribute('href')).toBe('/acme/settings/teams');
  });
});

describe('Sidebar, in the settings and back', () => {
  beforeEach(() => {
    navigation.pathname = '/acme/my-issues';
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  function sidebar(store: Store) {
    return (
      <Providers store={store} userId={ANA}>
        <Sidebar workspace="acme" />
      </Providers>
    );
  }

  it('gives its place to the list of settings and takes it back', async () => {
    const store = sidebarStore();
    const { rerender } = render(sidebar(store));
    expect(screen.queryByRole('navigation', { name: 'Settings' })).toBeNull();

    navigation.pathname = '/acme/settings/members';
    rerender(sidebar(store));
    expect(await screen.findByRole('navigation', { name: 'Settings' })).toBeDefined();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Create issue' })).toBeNull());
    expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();

    navigation.pathname = '/acme/my-issues';
    rerender(sidebar(store));
    expect(await screen.findByRole('navigation', { name: 'Pages' })).toBeDefined();
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Settings' })).toBeNull());
  });

  it('has it on a project’s settings too', () => {
    navigation.pathname = '/acme/project/SITE/settings';
    renderSidebar(ANA);
    expect(screen.getByRole('navigation', { name: 'Settings' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Create issue' })).toBeNull();
  });
});

describe('Sidebar, the rows stay where the person left them', () => {
  const ROW = 30;
  const VIEW = 100;
  /** Where each row lies in the box, by its address: jsdom lays nothing out. */
  let at: Record<string, number> = {};
  const scrollTo = vi.fn();

  beforeEach(() => {
    navigation.pathname = '/acme/my-issues';
    at = {};
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const box = this.closest('[data-box]') as HTMLElement | null;
      if (this === box) return new DOMRect(0, 0, 200, VIEW);
      const y = at[this.getAttribute('href') ?? ''] ?? 0;
      return new DOMRect(0, y - (box?.scrollTop ?? 0), 200, ROW);
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  /** The sidebar in a box that scrolls its rows, as Lurt's nav does when they don't fit. */
  function renderScrolling(store = sidebarStore()) {
    const user = userEvent.setup();
    const view = () => (
      <Providers store={store} userId={BEN}>
        {/* The address stays as it is: there is no router here to follow the link. */}
        <div data-box="" data-scrolls="" role="none" onClick={(event) => event.preventDefault()}>
          <Sidebar workspace="acme" />
        </div>
      </Providers>
    );
    const { container, rerender, unmount } = render(view());
    const box = container.querySelector('[data-box]') as HTMLElement;
    Object.defineProperties(box, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: VIEW },
      scrollTop: { value: 0, writable: true },
      scrollTo: { value: scrollTo },
    });
    return {
      user,
      box,
      unmount,
      go(pathname: string) {
        navigation.pathname = pathname;
        rerender(view());
      },
    };
  }

  /** Longer than a row is watched. */
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 600)));
  const link = (name: string | RegExp) => screen.getByRole('link', { name });

  const lessMotion = (wanted: boolean) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: wanted && query.includes('reduced-motion'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it('scrolls smoothly, once, to a row out of sight when the page was reached from elsewhere', async () => {
    lessMotion(false);
    const { go } = renderScrolling();
    at['/acme/projects'] = 500;
    go('/acme/projects');
    await settle();
    expect(scrollTo.mock.calls).toEqual([[{ top: 434, behavior: 'smooth' }]]);
  });

  it('does not animate it for someone who asked for less motion', async () => {
    lessMotion(true);
    const { go } = renderScrolling();
    at['/acme/projects'] = 500;
    go('/acme/projects');
    await settle();
    expect(scrollTo).toHaveBeenCalledWith({ top: 434, behavior: 'auto' });
  });

  it('leaves a row that is in sight where it is, however close to the edge', async () => {
    const { go } = renderScrolling();
    at['/acme/projects'] = VIEW - ROW;
    go('/acme/projects');
    await settle();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leaves the rows to a person who scrolls while the new row is still watched', async () => {
    const { box, go } = renderScrolling();
    go('/acme/projects');
    fireEvent.wheel(link('Projects'));
    box.scrollTop = 400;
    await settle();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('never moves for a row picked in the sidebar, clipped as it was, and moves again for another page', async () => {
    const { user, go } = renderScrolling();
    at['/acme/projects'] = VIEW - ROW / 2;
    await user.click(link('Projects'));
    go('/acme/projects');
    await settle();
    expect(scrollTo).not.toHaveBeenCalled();

    go('/acme/my-issues');
    go('/acme/projects');
    await settle();
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('counts a link opened in a new tab as nothing picked here', async () => {
    const { user, go } = renderScrolling();
    at['/acme/projects'] = 500;
    await user.keyboard('{Meta>}');
    await user.click(link('Projects'));
    await user.keyboard('{/Meta}');
    go('/acme/projects');
    await settle();
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('stays in the reopened sidebar as it did when the row was picked', async () => {
    const first = renderScrolling();
    at['/acme/projects'] = 500;
    await first.user.click(link('Projects'));
    first.go('/acme/projects');
    first.unmount();
    renderScrolling();
    await settle();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  const favorite = { ...rows.favorite(id('f1'), WEBSITE, { kind: 'project' }), user_id: BEN };

  it('does not go to the favorite of a project picked further down, among its team’s', async () => {
    const { user, box, go } = renderScrolling(sidebarStore({ favorite: [favorite] }));
    // Until the first page's row is watched no longer: it too would be scrolled back to.
    await settle();
    at['/acme/project/SITE'] = 0;
    box.scrollTop = 400;
    const inTeam = screen.getAllByRole('link', { name: 'Website' }).at(-1) as HTMLElement;
    await user.click(inTeam);
    go('/acme/project/SITE');
    await settle();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does not move when another row of the same page becomes current', async () => {
    const store = sidebarStore({ favorite: [favorite] });
    navigation.pathname = '/acme/project/SITE';
    const { box } = renderScrolling(store);
    await settle();
    box.scrollTop = 400;
    act(() => {
      store.batch((tx) => tx.deleteConfirmed('favorite', favorite.id));
    });
    await settle();
    expect(screen.getByRole('link', { name: 'Website' }).getAttribute('aria-current')).toBe('page');
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

/** How the page that is shown is changed, as the router does it. */
let route: (pathname: string) => void = () => {};
/** What happens while the next page is still being drawn. */
let meanwhile: () => void = () => {};

/** A part of the page slow enough that React stops for breath after it, in the middle of drawing. */
function Slow({ pathname }: { pathname: string }) {
  if (pathname === '/acme/settings') {
    meanwhile();
    const until = performance.now() + 10;
    while (performance.now() < until);
  }
  return null;
}

function Routed({ store }: { store: Store }) {
  const [pathname, setPathname] = useState('/acme/settings/profile');
  navigation.pathname = pathname;
  route = setPathname;
  return (
    <>
      <Providers store={store} userId={BEN}>
        <Sidebar workspace="acme" />
      </Providers>
      <Slow pathname={pathname} />
      <Slow pathname="" />
    </>
  );
}

describe('Sidebar, the app’s rows and the settings’ slide past each other', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, 'getAnimations');
    meanwhile = () => {};
  });

  it('keeps the settings that come back just as they have slid out', async () => {
    // A panel on its way out is there until the test says it has arrived.
    const arrive: (() => void)[] = [];
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value(this: Element) {
        if (!this.hasAttribute('data-ending-style')) return [];
        const finished = new Promise<void>((resolve) => arrive.push(resolve));
        return [{ effect: { getComputedTiming: () => ({ endTime: 300 }) }, finished }];
      },
    });
    render(<Routed store={sidebarStore()} />);
    act(() => route('/acme/my-issues'));
    const settingsArrive = arrive.at(-1) as () => void;

    // As in a browser: the way back to the settings is being drawn when their way out ends.
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    meanwhile = () => {
      meanwhile = () => {};
      settingsArrive();
    };
    startTransition(() => route('/acme/settings'));
    await new Promise((resolve) => setTimeout(resolve, 200));
    vi.unstubAllGlobals();

    expect(screen.getByRole('link', { name: 'Back to app' })).toBeDefined();
  });
});
