'use client';

import { Presence, SidebarAccount, SidebarGroup, SidebarNav, useSidebar as useLurtSidebar } from '@lurtia/lurt';
import {
  IconArchive,
  IconArrowsSplit,
  IconBell,
  IconBellCog,
  IconBrandGithub,
  IconCalendarEvent,
  IconChartBar,
  IconChevronDown,
  IconDevices,
  IconDoorExit,
  IconEdit,
  IconFileText,
  IconFilter2,
  IconInbox,
  IconKey,
  IconKeyboard,
  IconLock,
  IconLogout,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconStack2,
  IconSunMoon,
  IconTag,
  IconTarget,
  IconTemplate,
  IconUserCircle,
  IconUserEdit,
  IconUserPlus,
  IconUsers,
  IconUsersGroup,
  IconWebhook,
} from '@tabler/icons-react';
import { isWorkspaceAdmin, picturePath, type SyncRow, type WorkspaceRole } from '@thrustq/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { currentCycleOf, todayOf } from '../lib/cycle/cycles';
import { useFavorites } from '../lib/favorite/use-favorites';
import { useUnreadInboxCount } from '../lib/inbox/use-inbox';
import { useInviteScope } from '../lib/invitation/scope';
import { useNow } from '../lib/issue/use-now';
import { createWorkspacePath, routes } from '../lib/routes';
import {
  personLabel,
  selectSidebarTeams,
  selectTriageIssues,
  selectVisibleTeams,
  useCyclesOf,
  useNewAssignmentCount,
  useQuery,
  useSavedViews,
  useSidebarProjects,
  useSidebarTeams,
  useTeamViews,
  useUser,
  useWorkspace,
  useWorkspaceRole,
} from '../lib/store';
import { useConnectionGuard, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { needsReload } from '../lib/sync/status';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { useRefusedChange } from '../lib/sync/use-refused-change';
import { nestTeams } from '../lib/team/tree';
import { isSnoozed } from '../lib/triage/model';
import { openWorkspacePage, useUnreadByWorkspace, useWorkspaces } from '../lib/workspace/use-workspaces';
import { AppearanceDialog } from './appearance-dialog';
import { Avatar } from './avatar';
import { useOpenIssueSearch } from './command-menu-provider';
import { CountBadge } from './count-badge';
import { useCreateIssue } from './create-issue-provider';
import { FavoritesSection } from './favorites-section';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { LazyCreateProjectDialog, LazyCreateTeamDialog } from './lazy-create-dialogs';
import { LazyInviteDialog } from './lazy-invite-dialog';
import { DropdownMenu, type MenuItems } from './menu';
import { projectIconColors, projectIconOf } from './project-icon';
import { ShortcutSheet } from './shortcut-sheet';
import { CurrentFavorite, SidebarDetail, SidebarItem, SidebarRowAction } from './sidebar-item';
import { useSidebar } from './sidebar-provider';
import { SidebarSearchRow } from './sidebar-search-row';
import { SyncIndicator } from './sync-indicator';
import { useLeaveWorkspace } from './use-leave-workspace';
import { useSignOut } from './use-sign-out';

type Props = {
  /** The workspace slug from the address. Shown as the name until the workspace row is in the local copy. */
  workspace: string;
};

/** The current page, or a page under it (a project's settings keep the project selected). */
function isAt(pathname: string | null, href: string) {
  return pathname === href || Boolean(pathname?.startsWith(`${href}/`));
}

/**
 * The workspace menu (components.md, `menu` `workspace`): Members, Teams, Labels and Templates, Settings for an owner or
 * admin, Webhooks and Integrations for an owner, then Profile,
 * Notifications, Sessions, API tokens, Theme and Keyboard shortcuts (the person's own, #585, #442, #700, #404, #699 and
 * #590, in a group of their own), then Sign out last behind a divider, in the danger tone. "Invite people" is not repeated here: it is at the
 * bottom of the sidebar and in `⌘K`. Choosing an item that opens a page also closes the phone drawer, which a link
 * click does by itself (`SidebarDrawer`).
 */
function WorkspaceMenu({
  workspace,
  name,
  logoId,
  role,
}: {
  workspace: string;
  name: string;
  logoId: string | null | undefined;
  role: WorkspaceRole | null;
}) {
  const router = useRouter();
  const sidebar = useSidebar();
  const { start, dialog } = useSignOut();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const leave = useLeaveWorkspace(trigger);

  const open = (href: string) => () => {
    sidebar?.setDrawerOpen(false);
    router.push(href);
  };
  const remembered = useWorkspaces();
  const workspaces = remembered?.workspaces ?? [];
  // The open workspace's own count is on Inbox; the others' are asked for when the menu opens.
  const [unread, refreshUnread] = useUnreadByWorkspace();
  // Only for someone who has another to go to, or may make one (#716).
  const switcher = workspaces.length > 1 || remembered?.canCreate === true;
  const items: MenuItems = [
    ...(switcher
      ? [
          {
            id: 'workspaces',
            label: 'Workspaces',
            items: [
              ...workspaces.map((row) => ({
                id: `workspace-${row.id}`,
                label: row.name,
                checked: row.slug === workspace,
                exclusive: true,
                trailing:
                  row.slug === workspace ? undefined : <CountBadge count={unread.get(row.id) ?? 0} label="unread" />,
                onSelect: () => {
                  if (row.slug !== workspace) openWorkspacePage(routes.myIssues(row.slug));
                },
              })),
              ...(remembered?.canCreate
                ? [
                    {
                      id: 'create-workspace',
                      label: 'Create workspace',
                      icon: IconPlus,
                      onSelect: () => openWorkspacePage(createWorkspacePath),
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
    {
      id: 'pages',
      items: [
        { id: 'members', label: 'Members', icon: IconUsers, onSelect: open(routes.members(workspace)) },
        { id: 'teams', label: 'Teams', icon: IconUsersGroup, onSelect: open(routes.teams(workspace)) },
        { id: 'labels', label: 'Labels', icon: IconTag, onSelect: open(routes.labels(workspace)) },
        { id: 'templates', label: 'Templates', icon: IconTemplate, onSelect: open(routes.templates(workspace)) },
        ...(isWorkspaceAdmin(role)
          ? [{ id: 'settings', label: 'Settings', icon: IconSettings, onSelect: open(routes.settings(workspace)) }]
          : []),
        ...(role === 'owner'
          ? [
              { id: 'webhooks', label: 'Webhooks', icon: IconWebhook, onSelect: open(routes.webhooks(workspace)) },
              { id: 'github', label: 'Integrations', icon: IconBrandGithub, onSelect: open(routes.github(workspace)) },
            ]
          : []),
      ],
    },
    {
      // Personal, so for every member and apart from the workspace's own pages above (#404).
      id: 'personal',
      items: [
        { id: 'profile', label: 'Profile', icon: IconUserEdit, onSelect: open(routes.profile(workspace)) },
        {
          id: 'notifications',
          label: 'Notifications',
          icon: IconBellCog,
          onSelect: open(routes.notifications(workspace)),
        },
        { id: 'sessions', label: 'Sessions', icon: IconDevices, onSelect: open(routes.sessions(workspace)) },
        { id: 'tokens', label: 'API tokens', icon: IconKey, onSelect: open(routes.tokens(workspace)) },
        { id: 'theme', label: 'Theme', icon: IconSunMoon, onSelect: () => setThemeOpen(true) },
        {
          id: 'keyboard',
          label: 'Keyboard shortcuts',
          icon: IconKeyboard,
          shortcut: 'help',
          onSelect: () => setKeyboardOpen(true),
        },
      ],
    },
    {
      id: 'session',
      items: [
        {
          id: 'leave',
          label: 'Leave workspace',
          icon: IconDoorExit,
          tone: 'danger',
          disabled: leave.disabled !== undefined,
          disabledReason: leave.disabled,
          onSelect: leave.start,
        },
        { id: 'sign-out', label: 'Sign out', icon: IconLogout, tone: 'danger', onSelect: () => void start() },
      ],
    },
  ];

  return (
    <>
      <DropdownMenu
        label="Workspace menu"
        items={items}
        onOpenChange={(open) => {
          if (open && workspaces.length > 1) refreshUnread();
        }}
        trigger={
          <button
            ref={trigger}
            type="button"
            className="group/workspace flex h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-control ps-0.5 text-start outline-hidden motion-state hover:bg-surface-hover focus-visible:shadow-focus-accent data-popup-open:bg-surface-hover"
          >
            <Avatar
              name={name}
              userId={workspace}
              src={logoId ? picturePath(logoId) : undefined}
              size={40}
              aria-hidden
            />
            {/* As icons only the avatar is the whole button, and this stays its name. */}
            <span className="flex min-w-0 flex-1 flex-col motion-state in-data-collapsed:opacity-0">
              <span className="truncate text-body-lg-semibold text-text-primary leading-5">{name}</span>
              <span aria-hidden className="truncate text-body-xs text-text-tertiary">
                Thrustq
              </span>
            </span>
            <Icon
              as={IconChevronDown}
              className="me-2 shrink-0 text-text-secondary motion-state group-data-popup-open/workspace:rotate-180 in-data-collapsed:opacity-0"
            />
          </button>
        }
      />
      {dialog}
      {leave.dialog}
      <ShortcutSheet open={keyboardOpen} onOpenChange={setKeyboardOpen} returnFocus={trigger} />
      <AppearanceDialog open={themeOpen} onOpenChange={setThemeOpen} returnFocus={trigger} />
    </>
  );
}

/**
 * "Create team" after the teams, for owners and admins (F4): opens the create team dialog. Creating a team needs a
 * connection, so offline the row stays focusable and says so (`aria-disabled`, accessibility.md). After the team is made, the person lands on its Triage project, and the phone drawer closes.
 */
function CreateTeamItem({ workspace }: { workspace: string }) {
  const needsConnection = useNeedsConnectionText();
  const router = useRouter();
  const sidebar = useSidebar();
  const { online: canCreate } = useConnectionGuard();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  return (
    <>
      <SidebarItem
        ref={button}
        icon={IconPlus}
        label="Create team"
        unavailable={canCreate ? undefined : needsConnection}
        onClick={() => setOpen(true)}
      />
      <LazyCreateTeamDialog
        open={open}
        onOpenChange={setOpen}
        returnFocus={button}
        onCreated={(prefix) => {
          sidebar?.setDrawerOpen(false);
          router.push(routes.project(workspace, prefix));
        }}
      />
    </>
  );
}

/**
 * "Invite people" at the end of the sidebar's rows, for owners and admins (F2); `⌘K` lists it too (#586). It
 * opens the dialog for the team or project of the page being shown, else the workspace. Inviting needs a connection,
 * so offline the row stays focusable and says "Needs a connection" (`aria-disabled`, accessibility.md); the dialog
 * itself says it too, should it be open when the connection drops. The phone drawer stays open under the dialog, which
 * lives in it.
 */
function InviteItem() {
  const needsConnection = useNeedsConnectionText();
  const { online: canInvite } = useConnectionGuard();
  const scope = useInviteScope();
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  return (
    <>
      <SidebarItem
        ref={row}
        icon={IconUserPlus}
        label="Invite people"
        unavailable={canInvite ? undefined : needsConnection}
        onClick={() => setOpen(true)}
      />
      <LazyInviteDialog open={open} onOpenChange={setOpen} scope={scope} returnFocus={row} />
    </>
  );
}

/**
 * The "+" at a team's heading, for owners and admins (F5): opens the create project dialog with this team chosen. Like the team's
 * "+", it needs a connection: offline it stays focusable and says so in its tooltip. After the project is made, the
 * person lands on it, and the phone drawer closes.
 */
function CreateProjectButton({ workspace, team }: { workspace: string; team: SyncRow<'team'> }) {
  const needsConnection = useNeedsConnectionText();
  const router = useRouter();
  const sidebar = useSidebar();
  const { online: canCreate } = useConnectionGuard();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  return (
    <>
      <SidebarRowAction
        ref={button}
        icon={IconPlus}
        label={`Create project in ${team.name}`}
        tooltip={canCreate ? undefined : needsConnection}
        aria-disabled={canCreate ? undefined : true}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      />
      <LazyCreateProjectDialog
        open={open}
        onOpenChange={setOpen}
        teamId={team.id}
        returnFocus={button}
        onCreated={(prefix) => {
          sidebar?.setDrawerOpen(false);
          router.push(routes.project(workspace, prefix));
        }}
      />
    </>
  );
}

/**
 * One team: its name as the heading, a link to its page, over the triage queue, the cycles and the projects the person can
 * see in it. A team without any project still shows (F9), with a quiet line. For an owner or admin the heading has "+" and
 * settings (#180) and a project a settings link (#182), shown on hover and focus on a pointer device and always on touch.
 *
 * - "Triage queue" (#708) with how many issues wait, snoozed ones left out. It stays while issues are in triage after the
 *   queue was turned off, so none is out of reach.
 * - "Current cycle" and "Cycles" with cycles turned on (#427). "Current cycle" is the running cycle's page, and is left out
 *   on a day no cycle runs (days can sit between two cycles, cycles.md open point 1): a row that opened the list under that
 *   name would say something else than it does. A past cycle's page keeps "Cycles" selected.
 * - The Triage project has the inbox icon, a private one a lock after the name, read as "private". As icons only a project is
 *   its prefix.
 */
function TeamGroup({
  workspace,
  team,
  userId,
  manages,
  sub,
}: {
  workspace: string;
  team: SyncRow<'team'>;
  userId: string;
  manages: boolean;
  /** A sub-team listed under its parent (#715): indented. */
  sub: boolean;
}) {
  const pathname = usePathname();
  const { collapsed } = useLurtSidebar();
  const now = useNow();
  const projects = useSidebarProjects(team.id, userId);
  const waiting = useQuery(`triage:${team.id}:${userId}`, (query) => selectTriageIssues(query, team.id, userId));
  const cycles = useCyclesOf(team.cycles_enabled ? team.id : null);
  const current = currentCycleOf(cycles, todayOf(now));

  const href = routes.team(workspace, team.id);
  const settingsHref = routes.teamSettings(workspace, team.id);
  const triageHref = routes.triage(workspace, team.id);
  const toTriage = waiting.filter((issue) => !isSnoozed(issue, now)).length;
  const currentHref = current ? routes.cycle(workspace, team.id, current.number) : null;
  const cyclesHref = routes.cycles(workspace, team.id);
  const inCycle = pathname?.startsWith(`${href}/cycle/`) ?? false;
  const name = (
    <>
      {team.name}
      {sub && <span className="sr-only">, sub-team</span>}
    </>
  );

  return (
    <SidebarGroup
      className={cx('motion-resize', sub && !collapsed && 'ps-3')}
      label={
        // As icons only the heading is not drawn, so there is no link to land on unseen.
        collapsed ? (
          name
        ) : (
          // A colour of its own: easing one it inherits would start over on every frame the heading's own eases.
          <Link
            href={href}
            aria-current={pathname === href ? 'page' : undefined}
            className="-ms-2 block truncate rounded-control px-2 py-2 text-text-secondary outline-hidden motion-state hover:text-text-primary focus-visible:shadow-[inset_0_0_0_2px_var(--lurt-accent)] aria-[current=page]:text-accent pointer-coarse:py-4"
          >
            {name}
          </Link>
        )
      }
      actionVisibility="hover"
      action={
        manages ? (
          <>
            <CreateProjectButton key="create" workspace={workspace} team={team} />
            <SidebarRowAction
              key="settings"
              icon={IconSettings}
              label={`Settings of ${team.name}`}
              href={settingsHref}
              current={pathname === settingsHref}
            />
          </>
        ) : (
          // Without any action the heading is lower, too low for its link.
          <span />
        )
      }
    >
      {(team.triage_enabled || waiting.length > 0) && (
        <SidebarItem
          key="triage"
          icon={IconArrowsSplit}
          label="Triage queue"
          href={triageHref}
          selected={pathname === triageHref}
          trailing={toTriage > 0 ? <CountBadge count={toTriage} label="to triage" /> : undefined}
        />
      )}
      {team.cycles_enabled && currentHref && (
        <SidebarItem
          key="cycle"
          icon={IconRefresh}
          label="Current cycle"
          href={currentHref}
          selected={pathname === currentHref}
        />
      )}
      {team.cycles_enabled && (
        <SidebarItem
          key="cycles"
          icon={IconCalendarEvent}
          label="Cycles"
          href={cyclesHref}
          selected={pathname === cyclesHref || (inCycle && pathname !== currentHref)}
        />
      )}
      {projects.map((project) => {
        const projectHref = routes.project(workspace, project.prefix);
        const projectSettings = routes.projectSettings(workspace, project.prefix);
        return (
          <SidebarItem
            key={project.id}
            icon={project.id === team.default_project_id && !project.icon ? IconInbox : projectIconOf(project)}
            iconClassName={project.color ? projectIconColors[project.color] : undefined}
            mark={project.prefix}
            label={project.name}
            href={projectHref}
            selected={isAt(pathname, projectHref)}
            trailing={
              project.access === 'private' ? (
                <>
                  <Icon as={IconLock} className="shrink-0" />
                  <span className="sr-only">, private</span>
                </>
              ) : undefined
            }
            action={
              manages ? (
                <SidebarRowAction
                  key="settings"
                  icon={IconSettings}
                  label={`Project settings of ${project.name}`}
                  href={projectSettings}
                  current={pathname === projectSettings}
                />
              ) : undefined
            }
          />
        );
      })}
      {projects.length === 0 && (
        <li
          key="none"
          className="flex h-(--sidebar-row) items-center overflow-hidden whitespace-nowrap ps-(--sidebar-pad) text-small text-text-tertiary motion-state in-data-collapsed:opacity-0"
        >
          No projects you can see
        </li>
      )}
    </SidebarGroup>
  );
}

/**
 * "Saved views" (F19, #129): the person's own views by name, each a link to its page with `icon/filter`. The section is
 * hidden until a view exists, so a person who never saves one never sees it.
 */
function SavedViewsSection({ workspace, userId }: { workspace: string; userId: string }) {
  const pathname = usePathname();
  const views = useSavedViews(userId);
  if (views.length === 0) return null;
  return (
    <SidebarGroup label="Saved views">
      {views.map((view) => {
        const href = routes.view(workspace, view.id);
        return (
          <SidebarItem key={view.id} icon={IconFilter2} label={view.name} href={href} selected={pathname === href} />
        );
      })}
    </SidebarGroup>
  );
}

/**
 * "Team views" (P5, #444): the views shared with a team of the person, by name, each a link to its page with the team's
 * name after it. An owner sees the views of every team, like its teams. The person's own shared views are here, not under
 * "Saved views". Hidden until one exists.
 */
function TeamViewsSection({ workspace, userId }: { workspace: string; userId: string }) {
  const pathname = usePathname();
  const views = useTeamViews(userId);
  if (views.length === 0) return null;
  return (
    <SidebarGroup label="Team views">
      {views.map(({ view, team }) => {
        const href = routes.view(workspace, view.id);
        return (
          <SidebarItem
            key={view.id}
            icon={IconFilter2}
            label={view.name}
            href={href}
            selected={pathname === href}
            trailing={<SidebarDetail>{team.name}</SidebarDetail>}
          />
        );
      })}
    </SidebarGroup>
  );
}

/** The person at the bottom, a link to their profile. As icons only it is the picture. */
function Account({ workspace, userId }: { workspace: string; userId: string }) {
  const me = useUser(userId);
  if (!me) return null;
  const name = personLabel(me);
  return (
    <Link
      href={routes.profile(workspace)}
      className="shrink-0 rounded-control outline-hidden motion-state hover:bg-surface-hover focus-visible:shadow-focus-accent"
    >
      <span className="sr-only">Your profile, </span>
      <SidebarAccount
        avatar={<Avatar name={name} userId={me.id} size={40} aria-hidden />}
        name={name}
        email={me.email}
        // Lurt cuts a long name or address off; here it ends in an ellipsis.
        className="**:text-ellipsis"
      />
    </Link>
  );
}

/** The sync line over the account, folded away while the sidebar shows icons only: the header card has it then. */
function SyncLine() {
  const { collapsed } = useLurtSidebar();
  const sync = useSyncStatus();
  const refused = useRefusedChange();
  return (
    <Presence present={!collapsed}>
      <div className="mt-auto shrink-0 motion-fold">
        <div>
          <SyncIndicator state={sync.state} stopped={needsReload(sync.stopped)} refused={refused} />
        </div>
      </div>
    </Presence>
  );
}

/**
 * The Shell C sidebar (layout.md, "Shell C anatomy"), the contents of the Lurt sidebar around it: the dock
 * (`SidebarDock`, bare on the page) or the overlay or phone drawer (`SidebarDrawer`), which set its width and whether it
 * shows icons only. Top to bottom: the workspace menu and Create issue, Search issues, then in one box that scrolls Inbox
 * (with its unread count, #436), My issues and the other pages, the person's favorites and views, the teams with the projects the
 * person can see, and Create team and Invite people (owners); then the sync indicator and the person.
 *
 * It reads the person's teams, projects and role from the local copy (#91): a private project the person isn't in
 * and an archived project never appear. Create issue opens the create issue form (#105), Search the command menu (#193),
 * Invite people the invite dialog (#98).
 *
 * Keyboard (accessibility.md): every row is a link or a button in the tab order, in visual order, after the skip
 * link and before the header. The workspace menu opens with `Enter` or `Space` and moves with the arrows.
 */
export function Sidebar({ workspace }: Props) {
  const pathname = usePathname();
  const { collapsed } = useLurtSidebar();
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? null;
  const newAssignments = useNewAssignmentCount(userId ?? '');
  const unreadNotifications = useUnreadInboxCount(userId);
  const row = useWorkspace(identity?.workspaceId ?? '');
  const role = useWorkspaceRole(userId);
  const teams = useSidebarTeams(userId);
  const favorites = useFavorites(workspace);
  // Public teams the person is not in: the way to join them.
  const otherTeams = useQuery(`other-teams:${userId}`, (query) =>
    userId ? selectVisibleTeams(query, userId).length > selectSidebarTeams(query, userId).length : false,
  );
  const manages = isWorkspaceAdmin(role);
  const sidebar = useSidebar();
  const createIssue = useCreateIssue();
  const openSearch = useOpenIssueSearch();

  const create = () => {
    sidebar?.setDrawerOpen(false);
    createIssue.open();
  };

  return (
    <CurrentFavorite value={favorites.find((favorite) => favorite.href === pathname)?.href ?? null}>
      <div className="relative flex h-11 shrink-0 items-center gap-2 pt-1">
        <WorkspaceMenu workspace={workspace} name={row?.name ?? workspace} logoId={row?.logo_id} role={role} />
        {/* As icons only it is the first row below. */}
        <span className="motion-item shrink-0" data-collapsed={collapsed ? '' : undefined} inert={collapsed}>
          <span className="flex">
            <IconButton
              icon={IconEdit}
              label="Create issue"
              shortcut="create-issue"
              variant="primary"
              aria-haspopup="dialog"
              onClick={create}
            />
          </span>
        </span>
      </div>

      <SidebarSearchRow
        onClick={() => {
          // The drawer closes first: it is a modal dialog, and the menu opens over the page, not inside it.
          sidebar?.setDrawerOpen(false);
          openSearch?.();
        }}
      />

      {/* A `nav` in the sidebar's own: it can't be a mere group (ARIA in HTML). */}
      <SidebarNav aria-label="Pages" className="flex-auto">
        <SidebarGroup key="pages">
          {collapsed && <SidebarItem key="create" icon={IconEdit} label="Create issue" onClick={create} />}
          <SidebarItem
            key="inbox"
            icon={IconBell}
            label="Inbox"
            href={routes.inbox(workspace)}
            selected={isAt(pathname, routes.inbox(workspace))}
            trailing={unreadNotifications > 0 ? <CountBadge count={unreadNotifications} label="unread" /> : undefined}
          />
          <SidebarItem
            key="mine"
            icon={IconUserCircle}
            label="My issues"
            href={routes.myIssues(workspace)}
            selected={isAt(pathname, routes.myIssues(workspace))}
            trailing={newAssignments > 0 ? <CountBadge count={newAssignments} label="new" /> : undefined}
          />
          <SidebarItem
            key="projects"
            icon={IconStack2}
            label="Projects"
            href={routes.projects(workspace)}
            selected={isAt(pathname, routes.projects(workspace))}
          />
          {role !== 'guest' && (
            <SidebarItem
              key="initiatives"
              icon={IconTarget}
              label="Initiatives"
              href={routes.initiatives(workspace)}
              selected={
                isAt(pathname, routes.initiatives(workspace)) ||
                isAt(pathname, routes.timeline(workspace)) ||
                pathname.startsWith(routes.initiative(workspace, ''))
              }
            />
          )}
          <SidebarItem
            key="documents"
            icon={IconFileText}
            label="Documents"
            href={routes.documents(workspace)}
            selected={pathname.startsWith(routes.documents(workspace))}
          />
          <SidebarItem
            key="insights"
            icon={IconChartBar}
            label="Insights"
            href={routes.insights(workspace)}
            selected={isAt(pathname, routes.insights(workspace))}
          />
          <SidebarItem
            key="members"
            icon={IconUsers}
            label="Members"
            href={routes.members(workspace)}
            selected={isAt(pathname, routes.members(workspace))}
          />
          <SidebarItem
            key="archive"
            icon={IconArchive}
            label="Archive"
            href={routes.archive(workspace)}
            selected={isAt(pathname, routes.archive(workspace)) || isAt(pathname, routes.trash(workspace))}
          />
        </SidebarGroup>
        {userId && <FavoritesSection key="favorites" workspace={workspace} />}
        {userId && <SavedViewsSection key="saved-views" workspace={workspace} userId={userId} />}
        {userId && <TeamViewsSection key="team-views" workspace={workspace} userId={userId} />}
        {userId &&
          nestTeams(teams).map(({ team, sub }) => (
            <TeamGroup key={team.id} workspace={workspace} team={team} userId={userId} manages={manages} sub={sub} />
          ))}
        {(otherTeams || manages) && (
          <SidebarGroup key="more">
            {otherTeams && (
              <SidebarItem
                key="browse"
                icon={IconUsersGroup}
                label="Browse teams"
                href={routes.teams(workspace)}
                selected={isAt(pathname, routes.teams(workspace))}
              />
            )}
            {manages && <CreateTeamItem key="create" workspace={workspace} />}
            {manages && <InviteItem key="invite" />}
          </SidebarGroup>
        )}
      </SidebarNav>

      <SyncLine />
      {userId && <Account workspace={workspace} userId={userId} />}
    </CurrentFavorite>
  );
}
