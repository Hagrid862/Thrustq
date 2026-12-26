// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notification, preference } from '../lib/inbox/inbox-fixture';
import { id, rows } from '../lib/local-db/testing';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { cyclePagesRows, cyclePagesStore, NOW } from '../lib/store/cycle-pages-fixture';
import { StoreProvider } from '../lib/store/hooks';
import { LOGIN, listStore, OPS_TASK } from '../lib/store/list-fixture';
import { ANA, BEN, CAL, OTHER_TEAM, sidebarRows, sidebarStore, TEAM } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import { rememberWorkspaces } from '../lib/sync/identity-hint';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { readThemeChoice, setThemeChoice } from '../lib/theme';
import { AppShell } from './app-shell';
import { IssueJumpCommands } from './command-menu-issues';
import { CommandMenuProvider } from './command-menu-provider';
import { CreateIssueProvider } from './create-issue-provider';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { Sidebar } from './sidebar';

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

const labels = (list: HTMLElement) =>
  within(list)
    .getAllByRole('link')
    .map((link) => link.textContent || link.getAttribute('aria-label'));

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
    expect(within(nav).getByRole('heading', { level: 2, name: 'Teams' })).toBeDefined();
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
      expect(screen.queryByRole('heading', { name: 'Saved views' })).toBeNull();
    });

    it('lists the person’s views by name under "Saved views", each linking to its page', () => {
      const v2 = id('f2');
      const store = sidebarStore({
        saved_view: [view(id('f1'), 'Urgent bugs'), view(v2, 'Alpha'), view(id('f3'), 'Ana only', ANA)],
      });
      renderSidebar(BEN, store);
      const section = screen.getByRole('region', { name: 'Saved views' });
      expect(labels(section)).toEqual(['Alpha', 'Urgent bugs']);
      expect(within(section).getByRole('link', { name: 'Alpha' }).getAttribute('href')).toBe(`/acme/views/${v2}`);
      expect(screen.queryByRole('link', { name: 'Ana only' })).toBeNull();
    });

    // jsdom lays nothing out, so this holds the structure that keeps Teams in sight however many views there are.
    it('scrolls the views in a capped box of their own, with Teams outside it (#589)', () => {
      renderSidebar(BEN, sidebarStore({ saved_view: [view(id('f1'), 'Mine')] }));
      const box = screen.getByRole('region', { name: 'Saved views' }).parentElement as HTMLElement;
      expect(box.className).toContain('max-h-[max(96px,30%)]');
      expect(box.className).toContain('overflow-y-auto');
      const teams = screen.getByRole('region', { name: 'Teams' });
      expect(box.contains(teams)).toBe(false);
      expect(teams.parentElement).toBe(box.parentElement);
    });

    // An `sr-only` text is absolutely positioned: a scroll box that isn't positioned doesn't clip it, and it stretches
    // the whole document, which then scrolls the app off the screen. jsdom lays nothing out, so this holds the classes.
    it('positions every scroll box, so no screen-reader text leaves it and stretches the page (#589)', () => {
      const { nav } = renderSidebar(
        BEN,
        sidebarStore({ saved_view: [{ ...view(id('f1'), 'Shared'), shared_with_team_id: TEAM, user_id: ANA }] }),
      );
      expect(nav.querySelector('.sr-only')).not.toBeNull();
      const boxes = [nav, ...nav.querySelectorAll('.overflow-y-auto')];
      expect(boxes).toHaveLength(3);
      for (const box of boxes) expect(box.classList.contains('relative'), box.outerHTML.slice(0, 120)).toBe(true);
    });

    it('keeps a view shared with a team out of "Saved views": it is under "Team views"', () => {
      const store = sidebarStore({
        saved_view: [view(id('f1'), 'Mine'), { ...view(id('f2'), 'Shared by me'), shared_with_team_id: TEAM }],
      });
      renderSidebar(BEN, store);
      expect(labels(screen.getByRole('region', { name: 'Saved views' }))).toEqual(['Mine']);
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
      expect(screen.queryByRole('heading', { name: 'Team views' })).toBeNull();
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
      const section = screen.getByRole('region', { name: 'Team views' });
      expect(labels(section)).toEqual(['Alpha, Web', 'Urgent bugs, Web']);
      expect(
        within(section)
          .getByRole('link', { name: /^Alpha\b.*Web$/ })
          .getAttribute('href'),
      ).toBe(`/acme/views/${id('f2')}`);
      expect(screen.queryByRole('link', { name: /Apps only/ })).toBeNull();
      // The person's own shared view is here, not under Saved views.
      expect(screen.queryByRole('region', { name: 'Saved views' })).toBeNull();
    });

    it('lists the views of every team for an owner of the workspace', () => {
      const store = sidebarStore({
        saved_view: [shared(id('f1'), 'Web view', TEAM, BEN), shared(id('f3'), 'Apps view', OTHER_TEAM, CAL)],
      });
      renderSidebar(ANA, store);
      expect(labels(screen.getByRole('region', { name: 'Team views' }))).toEqual(['Apps view, Apps', 'Web view, Web']);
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
      expect(labels(screen.getByRole('region', { name: 'Team views' }))).toEqual(['Open view, Web']);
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
      expect(labels(web)).toEqual(['Web', 'Triage', 'Security, private', 'Website']);
      const hrefs = within(web)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'));
      expect(hrefs[0]).toBe(`/acme/team/${id('b1')}`);
      expect(hrefs.slice(1)).toEqual(['/acme/project/WEB', '/acme/project/SEC', '/acme/project/SITE']);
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
        'Web',
        'Settings of Web',
        'Triage',
        'Project settings of Triage',
        'Ops, private',
        'Project settings of Ops',
        'Security, private',
        'Project settings of Security',
        'Website',
        'Project settings of Website',
      ]);
      expect(labels(screen.getByRole('list', { name: 'Apps' }))).toEqual([
        'Apps',
        'Settings of Apps',
        'Mobile',
        'Project settings of Mobile',
      ]);
      expect(screen.queryByRole('link', { name: /Old/ })).toBeNull();
    });

    it('links each team to its settings page for an owner only', () => {
      renderSidebar(ANA);
      expect(screen.getByRole('link', { name: 'Settings of Web' }).getAttribute('href')).toBe(
        `/acme/team/${TEAM}/settings`,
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

    it('marks the project settings entry as the current page while it is open', () => {
      navigation.pathname = '/acme/project/SITE/settings';
      renderSidebar(ANA);
      expect(screen.getByRole('link', { name: 'Project settings of Website' }).getAttribute('aria-current')).toBe(
        'page',
      );
    });

    it('marks the team settings entry as the current page while it is open', () => {
      navigation.pathname = `/acme/team/${TEAM}/settings`;
      renderSidebar(ANA);
      expect(screen.getByRole('link', { name: 'Settings of Web' }).getAttribute('aria-current')).toBe('page');
      expect(screen.getByRole('link', { name: 'Web' }).getAttribute('aria-current')).toBeNull();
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
      expect(within(apps).getByRole('link', { name: 'Apps' })).toBeDefined();
      expect(within(apps).getByText('No projects you can see')).toBeDefined();
      expect(within(apps).queryByRole('link', { name: /Mobile/ })).toBeNull();
    });

    it('selects the open project, also on its settings page', () => {
      navigation.pathname = '/acme/project/SEC/settings';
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

    it('opens it for the team on its page and its settings', async () => {
      await invite(`/acme/team/${TEAM}`);
      expect(await screen.findByRole('dialog', { name: 'Invite people to Web' })).toBeDefined();
      cleanup();
      await invite(`/acme/team/${TEAM}/settings`);
      expect(await screen.findByRole('dialog', { name: 'Invite people to Web' })).toBeDefined();
    });

    it('opens it for the project on its page and its settings', async () => {
      await invite('/acme/project/SITE');
      expect(await screen.findByRole('dialog', { name: 'Invite people to Website' })).toBeDefined();
      cleanup();
      await invite('/acme/project/WEB/settings');
      expect(await screen.findByRole('dialog', { name: 'Invite people to Web Triage' })).toBeDefined();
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

    it('stays focusable but unavailable offline, with the reason in its tooltip, and opens nothing', async () => {
      const { user } = renderSidebar(ANA, sidebarStore(), fakeEngine({ ...online, state: 'offline' }));
      const button = screen.getByRole('button', { name: 'Invite people' });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect((button as HTMLButtonElement).disabled).toBe(false);
      await user.tab();
      await user.hover(button);
      expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', 'Needs a connection');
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

    it('offers Members, Settings for an owner, and Sign out last', async () => {
      const { menu } = await open(ANA);
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.textContent),
      ).toEqual([
        'Members',
        'Teams',
        'Labels',
        'Templates',
        'Settings',
        'Your account',
        'Theme',
        'Keyboard shortcuts?',
        'Leave workspace',
        'Sign out',
      ]);
    });

    /** Picks a page of the "Your account" submenu. */
    const account = async (user: Awaited<ReturnType<typeof open>>['user'], menu: HTMLElement, name: string) => {
      await user.click(within(menu).getByRole('menuitem', { name: 'Your account' }));
      // Without the pointer's path: jsdom has no layout, so the move to a submenu would read as leaving it.
      fireEvent.click(await screen.findByRole('menuitem', { name }));
    };

    it('changes the theme from its submenu, with the current one checked', async () => {
      const { user, menu } = await open(BEN);
      await user.click(within(menu).getByRole('menuitem', { name: 'Theme' }));
      const dark = await screen.findByRole('menuitemradio', { name: 'Dark' });
      expect(screen.getByRole('menuitemradio', { name: 'System' }).getAttribute('aria-checked')).toBe('true');
      fireEvent.click(dark);
      expect(readThemeChoice()).toBe('dark');
      setThemeChoice('system');
    });

    it('offers a member no Settings and no Webhooks', async () => {
      const { menu } = await open(BEN);
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.textContent),
      ).toEqual([
        'Members',
        'Teams',
        'Labels',
        'Templates',
        'Your account',
        'Theme',
        'Keyboard shortcuts?',
        'Leave workspace',
        'Sign out',
      ]);
    });

    it('keeps the only owner from leaving, and says why (#700)', async () => {
      const engine = fakeEngine();
      const { user, nav } = renderSidebar(ANA, sidebarStore(), engine);
      await user.click(within(nav).getByRole('button', { name: 'Acme' }));
      const item = await screen.findByRole('menuitem', { name: /Leave workspace/ });
      expect(item.getAttribute('aria-disabled')).toBe('true');
      await user.click(item);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(engine.mutate).not.toHaveBeenCalled();
    });

    it('asks before leaving, then sends workspace.leave (#700)', async () => {
      const engine = fakeEngine();
      const { user, nav } = renderSidebar(BEN, sidebarStore(), engine);
      await user.click(within(nav).getByRole('button', { name: 'Acme' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Leave workspace' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Leave Acme?' });
      expect(engine.mutate).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Leave workspace' }));
      expect(engine.mutate).toHaveBeenCalledWith('workspace.leave', {});
      await waitFor(() => expect(engine.pull).toHaveBeenCalled());
    });

    it('opens the members page', async () => {
      const { user, menu } = await open(BEN);
      await user.click(within(menu).getByRole('menuitem', { name: 'Members' }));
      expect(navigation.push).toHaveBeenCalledWith('/acme/settings/members');
    });

    it('opens the profile page for a member', async () => {
      const { user, menu } = await open(BEN);
      await account(user, menu, 'Profile');
      expect(navigation.push).toHaveBeenCalledWith('/acme/settings/profile');
    });

    it('opens the API tokens page for a member, who has no Settings', async () => {
      const { user, menu } = await open(BEN);
      await account(user, menu, 'API tokens');
      expect(navigation.push).toHaveBeenCalledWith('/acme/settings/tokens');
    });

    it('opens the notifications page for a member, who has no Settings', async () => {
      const { user, menu } = await open(BEN);
      await account(user, menu, 'Notifications');
      expect(navigation.push).toHaveBeenCalledWith('/acme/settings/notifications');
    });

    it('opens the settings page for an owner', async () => {
      const { user, menu } = await open(ANA);
      await user.click(within(menu).getByRole('menuitem', { name: 'Settings' }));
      expect(navigation.push).toHaveBeenCalledWith('/acme/settings');
    });

    it('has the switch for the single-key shortcuts, on by default, and gives focus back on close', async () => {
      window.localStorage.removeItem('thrustq-single-key-shortcuts');
      const { user } = await open(BEN);
      const trigger = () => screen.getByRole('button', { name: 'Acme' });
      const create = () => screen.getByRole('button', { name: 'Create issue' });
      await user.click(screen.getByRole('menuitem', { name: 'Keyboard shortcuts' }));
      const box = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
      const toggle = within(box).getByRole('switch', { name: /Single-key shortcuts/ }) as HTMLInputElement;
      expect(toggle.checked).toBe(true);

      await user.click(toggle);
      expect(toggle.checked).toBe(false);
      expect(window.localStorage.getItem('thrustq-single-key-shortcuts')).toBe('off');
      await user.click(within(box).getByRole('button', { name: 'Close dialog' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(trigger()));
      // No key is offered that does nothing: `C` is gone from the row.
      expect(create().getAttribute('aria-keyshortcuts')).toBeNull();

      act(() => setSingleKeyShortcuts(true));
      expect(create().getAttribute('aria-keyshortcuts')).toBe('C');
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
        order.push(el.getAttribute('aria-label') ?? el.textContent ?? '');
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
        'Create team',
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
        'Archive',
        'Invite people',
      ]);
    });

    it('opens the workspace menu with Enter, moves with the arrows and returns focus on Escape', async () => {
      const { user, nav } = renderSidebar(ANA);
      const trigger = within(nav).getByRole('button', { name: 'Acme' });
      trigger.focus();
      await user.keyboard('{Enter}');
      const menu = await screen.findByRole('menu', { name: 'Workspace menu' });
      await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
      expect(document.activeElement?.textContent).toBe('Members');
      await user.keyboard('{ArrowDown}');
      expect(document.activeElement?.textContent).toBe('Teams');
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
    expect(labels(web)).toEqual(['Web', 'Current cycle', 'Cycles', 'Triage', 'Security, private', 'Website']);
    const hrefs = within(web)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(hrefs.slice(0, 3)).toEqual([
      `/acme/team/${TEAM}`,
      `/acme/team/${TEAM}/cycle/2`,
      `/acme/team/${TEAM}/cycles`,
    ]);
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

  it('shows the "+" next to Teams to owners only', () => {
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

  it('returns focus to the "+" when the dialog is cancelled with Esc', async () => {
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

  it('is disabled offline with the reason in its tooltip, and opens nothing', async () => {
    const engine = fakeEngine({ ...online, state: 'offline' });
    const { user, nav } = renderSidebar(ANA, sidebarStore(), engine);
    const button = plus(nav) as HTMLElement;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.focus();
    expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', 'Needs a connection');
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
    expect(within(dialog).getByRole('button', { name: 'Team: Apps' })).toBeDefined();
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
      within(await screen.findByRole('dialog', { name: 'Create project' })).getByRole('button', { name: 'Team: Web' }),
    ).toBeDefined();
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
        <AppShell sidebar={<Sidebar workspace="acme" />}>
          <ShellHeader title="My issues" />
          <ShellContent>List</ShellContent>
        </AppShell>
      </Providers>,
    );
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Sidebar' });
    const web = within(drawer).getByRole('list', { name: 'Web' });
    expect(labels(web)).toEqual(['Web', 'Triage', 'Security, private', 'Website']);
    expect(within(drawer).queryByRole('link', { name: /Ops/ })).toBeNull();
    expect(within(drawer).getByRole('button', { name: 'Acme' })).toBeDefined();
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
  });

  it('closes the drawer once a team is created from it, and opens the team', async () => {
    setViewportWidth(600);
    const user = userEvent.setup();
    render(
      <Providers store={sidebarStore()} userId={ANA} engine={fakeEngine()}>
        <AppShell sidebar={<Sidebar workspace="acme" />}>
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
          <AppShell sidebar={<Sidebar workspace="acme" />}>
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

  it('gives an admin what an owner has for teams and settings', async () => {
    const { user, nav } = renderSidebar(BEN, admin(), fakeEngine());
    expect(within(nav).getByRole('button', { name: 'Create team' })).toBeDefined();
    expect(within(nav).getByRole('link', { name: 'Settings of Web' })).toBeDefined();
    await user.click(within(nav).getByRole('button', { name: 'Acme' }));
    const menu = await screen.findByRole('menu', { name: 'Workspace menu' });
    expect(within(menu).getByRole('menuitem', { name: 'Settings' })).toBeDefined();
  });

  it('indents a sub-team under its parent', () => {
    const [web, apps] = sidebarRows.team as [(typeof sidebarRows.team)[number], (typeof sidebarRows.team)[number]];
    renderSidebar(ANA, sidebarStore({ team: [{ ...web, parent_id: OTHER_TEAM }, apps] }));
    const lists = screen.getAllByRole('list').map((list) => list.getAttribute('aria-label'));
    expect(lists.filter((name) => name === 'Apps' || name === 'Web, sub-team')).toEqual(['Apps', 'Web, sub-team']);
  });

  it('offers to browse teams only when there is a public one to join', () => {
    renderSidebar(BEN);
    expect(screen.queryByRole('link', { name: 'Browse teams' })).toBeNull();
    cleanup();
    const [web, apps] = sidebarRows.team as [(typeof sidebarRows.team)[number], (typeof sidebarRows.team)[number]];
    renderSidebar(BEN, sidebarStore({ team: [web, { ...apps, access: 'public' as const }] }));
    expect(screen.getByRole('link', { name: 'Browse teams' }).getAttribute('href')).toBe('/acme/teams');
  });
});
