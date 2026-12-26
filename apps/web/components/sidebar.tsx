'use client';

import {
  IconArchive,
  IconArrowsSplit,
  IconBell,
  IconBellCog,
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
  IconSearch,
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
} from '@tabler/icons-react';
import { isWorkspaceAdmin, picturePath, type SyncRow, type WorkspaceRole } from '@thrustq/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { currentCycleOf, todayOf } from '../lib/cycle/cycles';
import { useUnreadInboxCount } from '../lib/inbox/use-inbox';
import { useInviteScope } from '../lib/invitation/scope';
import { useNow } from '../lib/issue/use-now';
import { createWorkspacePath, routes } from '../lib/routes';
import {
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
  useWorkspace,
  useWorkspaceRole,
} from '../lib/store';
import { useConnectionGuard, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { needsReload } from '../lib/sync/status';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { useRefusedChange } from '../lib/sync/use-refused-change';
import { nestTeams } from '../lib/team/tree';
import { setThemeChoice, themeChoices, themeNames } from '../lib/theme';
import { isSnoozed } from '../lib/triage/model';
import { moreBelowFade, useMoreBelow } from '../lib/use-more-below';
import { useThemeChoice } from '../lib/use-theme';
import { openWorkspacePage, useUnreadByWorkspace, useWorkspaces } from '../lib/workspace/use-workspaces';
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
import { SidebarItem, sidebarRow } from './sidebar-item';
import { useSidebar } from './sidebar-provider';
import { SyncIndicator } from './sync-indicator';
import { themeIcons } from './theme-command';
import { useLeaveWorkspace } from './use-leave-workspace';
import { useSignOut } from './use-sign-out';

type Props = {
  /** The workspace slug from the address. Shown as the name until the workspace row is in the local copy. */
  workspace: string;
  className?: string;
};

/** A line at the head of a scrolled box: without it its rows read as more of the list above. */
const scrolledEdge = 'border-t border-transparent data-scrolled:border-border-default';

/** The current page, or a page under it (a project's settings keep the project selected). */
function isAt(pathname: string | null, href: string) {
  return pathname === href || Boolean(pathname?.startsWith(`${href}/`));
}

/**
 * The workspace menu (components.md, `menu` `workspace`): Members, Teams, Labels and Templates, Settings for an owner or
 * admin (Webhooks and Integrations are reached from there, in the settings pages' own list), then the person's own: "Your
 * account" (Profile, Notifications, Sessions, API tokens; #585, #442, #700, #404), Theme (#699) and Keyboard shortcuts
 * (#590), then Leave workspace and Sign out behind dividers, in the danger tone. "Invite people" is not repeated here: it
 * is at the bottom of the sidebar and in `⌘K`. Choosing an item that opens a page also closes the phone drawer, which a link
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
  const theme = useThemeChoice();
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
      label: 'This workspace',
      items: [
        { id: 'members', label: 'Members', icon: IconUsers, onSelect: open(routes.members(workspace)) },
        { id: 'teams', label: 'Teams', icon: IconUsersGroup, onSelect: open(routes.teams(workspace)) },
        { id: 'labels', label: 'Labels', icon: IconTag, onSelect: open(routes.labels(workspace)) },
        { id: 'templates', label: 'Templates', icon: IconTemplate, onSelect: open(routes.templates(workspace)) },
        ...(isWorkspaceAdmin(role)
          ? [{ id: 'settings', label: 'Settings', icon: IconSettings, onSelect: open(routes.settings(workspace)) }]
          : []),
      ],
    },
    {
      // Personal, so for every member and apart from the workspace's own pages above (#404).
      id: 'personal',
      items: [
        {
          id: 'account',
          label: 'Your account',
          icon: IconUserCircle,
          submenu: [
            { id: 'profile', label: 'Profile', icon: IconUserEdit, onSelect: open(routes.profile(workspace)) },
            {
              id: 'notifications',
              label: 'Notifications',
              icon: IconBellCog,
              onSelect: open(routes.notifications(workspace)),
            },
            { id: 'sessions', label: 'Sessions', icon: IconDevices, onSelect: open(routes.sessions(workspace)) },
            { id: 'tokens', label: 'API tokens', icon: IconKey, onSelect: open(routes.tokens(workspace)) },
          ],
        },
        {
          id: 'theme',
          label: 'Theme',
          icon: IconSunMoon,
          submenu: themeChoices.map((choice) => ({
            id: `theme-${choice}`,
            label: themeNames[choice],
            icon: themeIcons[choice],
            checked: choice === theme,
            exclusive: true,
            onSelect: () => setThemeChoice(choice),
          })),
        },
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
      id: 'leave',
      // A finger has no tooltip, so why the row can't be picked is written under it.
      footnote: leave.disabled,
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
      ],
    },
    {
      id: 'session',
      items: [{ id: 'sign-out', label: 'Sign out', icon: IconLogout, tone: 'danger', onSelect: () => void start() }],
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
            className={cx(sidebarRow, 'flex-1 text-text-primary hover:bg-surface-chip')}
          >
            <Avatar
              name={name}
              userId={workspace}
              src={logoId ? picturePath(logoId) : undefined}
              size={20}
              aria-hidden
            />
            <span className="min-w-0 truncate text-body-medium">{name}</span>
            <Icon as={IconChevronDown} className="shrink-0 text-text-secondary" />
          </button>
        }
      />
      {dialog}
      {leave.dialog}
      <ShortcutSheet open={keyboardOpen} onOpenChange={setKeyboardOpen} returnFocus={trigger} />
    </>
  );
}

/**
 * The "+" next to Teams, for owners and admins (F4): opens the create team dialog. Creating a team needs a connection, so
 * offline the button stays focusable and says so in its tooltip (`aria-disabled`, accessibility.md). After the team
 * is made, the person lands on its Triage project, and the phone drawer closes.
 */
function CreateTeamButton({ workspace }: { workspace: string }) {
  const needsConnection = useNeedsConnectionText();
  const router = useRouter();
  const sidebar = useSidebar();
  const { online: canCreate } = useConnectionGuard();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  return (
    <>
      <IconButton
        ref={button}
        icon={IconPlus}
        label="Create team"
        tooltip={canCreate ? undefined : needsConnection}
        aria-disabled={canCreate ? undefined : true}
        aria-haspopup="dialog"
        // The ring inset: the scroll box of "Teams" would cut it.
        className="-outline-offset-2 max-md:size-44"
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
 * "Invite people" at the bottom of the sidebar, for owners and admins (F2); `⌘K` lists it too (#586). It
 * opens the dialog for the team or project of the page being shown, else the workspace. Inviting needs a connection,
 * so offline the row stays focusable and says "Needs a connection" (`aria-disabled`, accessibility.md); the dialog
 * itself says it too, should it be open when the connection drops. The phone drawer stays open under the dialog, which
 * lives in it.
 */
function InviteButton() {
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
 * A team row's "+" and settings link: always shown on touch, and on hover or focus of the row where there is a mouse,
 * so they don't compete with the names.
 */
const teamRowAction =
  'pointer-fine:md:opacity-0 pointer-fine:md:focus-visible:opacity-100 pointer-fine:md:data-popup-open:opacity-100 pointer-fine:md:group-hover/team:opacity-100 pointer-fine:md:group-focus-within/team:opacity-100';

/**
 * The "+" in a team's row, for owners and admins (F5): opens the create project dialog with this team chosen. Like the team's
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
      <IconButton
        ref={button}
        icon={IconPlus}
        label={`Create project in ${team.name}`}
        tooltip={canCreate ? undefined : needsConnection}
        size="small"
        aria-disabled={canCreate ? undefined : true}
        aria-haspopup="dialog"
        className={cx('absolute top-1/2 right-28 -translate-y-1/2 max-md:right-44 max-md:size-44', teamRowAction)}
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
 * A project row: the Triage project has the inbox icon, a private one a lock after the name, read as "private". For
 * an owner it has a settings link beside it (#182), shown on hover and focus on a pointer device and always on touch.
 * On phones only the open project has it, so a column of gears doesn't compete with the names.
 */
function ProjectRow({
  workspace,
  project,
  triage,
  manages,
}: {
  workspace: string;
  project: SyncRow<'project'>;
  triage: boolean;
  manages: boolean;
}) {
  const pathname = usePathname();
  const href = routes.project(workspace, project.prefix);
  const settingsHref = routes.projectSettings(workspace, project.prefix);
  const isPrivate = project.access === 'private';
  const open = isAt(pathname, href);
  return (
    <>
      <SidebarItem
        icon={triage && !project.icon ? IconInbox : projectIconOf(project)}
        iconClassName={project.color ? projectIconColors[project.color] : undefined}
        label={project.name}
        indent
        href={href}
        selected={open}
        // The lock stands where the counts of other rows do, and makes room only while the gear is there.
        className={
          manages
            ? cx(
                'md:group-focus-within/row:pr-32 md:group-hover/row:pr-32',
                pathname === settingsHref && 'md:pr-32',
                open && 'max-md:pr-44',
              )
            : undefined
        }
        trailing={
          isPrivate ? (
            <span className="flex w-20 shrink-0 justify-center">
              <Icon as={IconLock} className="text-text-tertiary" />
              <span className="sr-only">, private</span>
            </span>
          ) : undefined
        }
      />
      {manages && (
        // A link of its own beside the project's, not inside it: links don't nest. Project settings is for admins (#182).
        <Link
          href={settingsHref}
          aria-label={`Project settings of ${project.name}`}
          aria-current={pathname === settingsHref ? 'page' : undefined}
          className={cx(
            'absolute top-0 right-4 grid h-full w-24 place-items-center rounded-8 text-text-tertiary -outline-offset-2 hover:bg-surface-chip hover:text-text-secondary max-md:right-0 max-md:h-44 max-md:w-44 md:opacity-0 md:focus-visible:opacity-100 md:group-focus-within/row:opacity-100 md:group-hover/row:opacity-100 md:aria-[current=page]:opacity-100',
            !open && 'max-md:hidden',
          )}
        >
          <Icon as={IconSettings} />
        </Link>
      )}
    </>
  );
}

/**
 * "Triage queue" under a team with the queue on (#708), with how many issues wait, snoozed ones left out. It stays
 * while issues are in triage after the queue was turned off, so none is out of reach.
 */
function TeamTriageLink({ workspace, team, userId }: { workspace: string; team: SyncRow<'team'>; userId: string }) {
  const pathname = usePathname();
  const issues = useQuery(`triage:${team.id}:${userId}`, (query) => selectTriageIssues(query, team.id, userId));
  const now = useNow();
  if (!team.triage_enabled && issues.length === 0) return null;
  const href = routes.triage(workspace, team.id);
  return (
    <li className="flex flex-col">
      <SidebarItem
        icon={IconArrowsSplit}
        label="Triage queue"
        indent
        href={href}
        selected={pathname === href}
        trailing={<CountBadge count={issues.filter((issue) => !isSnoozed(issue, now)).length} label="to triage" />}
      />
    </li>
  );
}

/**
 * "Current cycle" and "Cycles" under a team that has cycles turned on (#427). "Current cycle" is the running cycle's page,
 * and is left out on a day no cycle runs (days can sit between two cycles, cycles.md open point 1): a row that opened
 * the list under that name would say something else than it does. A past cycle's page keeps "Cycles" selected.
 */
function TeamCycleLinks({ workspace, team }: { workspace: string; team: SyncRow<'team'> }) {
  const pathname = usePathname();
  const cycles = useCyclesOf(team.cycles_enabled ? team.id : null);
  const current = currentCycleOf(cycles, todayOf(useNow()));
  if (!team.cycles_enabled) return null;
  const currentHref = current ? routes.cycle(workspace, team.id, current.number) : null;
  const listHref = routes.cycles(workspace, team.id);
  const inCycle = pathname?.startsWith(`${routes.team(workspace, team.id)}/cycle/`) ?? false;
  return (
    <>
      {currentHref && (
        <li className="flex flex-col">
          <SidebarItem
            icon={IconRefresh}
            label="Current cycle"
            indent
            href={currentHref}
            selected={pathname === currentHref}
          />
        </li>
      )}
      <li className="flex flex-col">
        <SidebarItem
          icon={IconCalendarEvent}
          label="Cycles"
          indent
          href={listHref}
          selected={pathname === listHref || (inCycle && pathname !== currentHref)}
        />
      </li>
    </>
  );
}

/** One team and the projects the person can see in it. A team without any still shows (F9), with a quiet line. */
function TeamSection({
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
  const projects = useSidebarProjects(team.id, userId);
  const href = routes.team(workspace, team.id);
  const settingsHref = routes.teamSettings(workspace, team.id);
  return (
    <ul aria-label={sub ? `${team.name}, sub-team` : team.name} className={cx('flex flex-col gap-2', sub && 'pl-24')}>
      <li className="group/team relative flex flex-col">
        <SidebarItem
          leading={
            // Drawn by CSS, so the row's text stays the team's name.
            <span
              aria-hidden
              data-initial={[...team.name][0]?.toUpperCase()}
              className="grid size-16 shrink-0 place-items-center rounded-4 bg-surface-chip text-micro font-semibold text-text-secondary before:content-[attr(data-initial)] group-hover/sidebar-item:bg-surface-raised"
            />
          }
          label={team.name}
          href={href}
          selected={pathname === href}
          className={manages ? 'pr-56 max-md:pr-88' : undefined}
        />
        {manages && <CreateProjectButton workspace={workspace} team={team} />}
        {manages && (
          // A link of its own beside the team's, not inside it: links don't nest. Team settings is for admins (#180).
          <Link
            href={settingsHref}
            aria-label={`Settings of ${team.name}`}
            aria-current={pathname === settingsHref ? 'page' : undefined}
            className={cx(
              'absolute top-0 right-4 grid h-full w-24 place-items-center rounded-8 text-text-tertiary -outline-offset-2 hover:bg-surface-chip hover:text-text-secondary max-md:right-0 max-md:h-44 max-md:w-44 aria-[current=page]:opacity-100',
              teamRowAction,
            )}
          >
            <Icon as={IconSettings} />
          </Link>
        )}
      </li>
      <TeamTriageLink workspace={workspace} team={team} userId={userId} />
      <TeamCycleLinks workspace={workspace} team={team} />
      {projects.map((project) => (
        <li key={project.id} className="group/row relative flex flex-col">
          <ProjectRow
            workspace={workspace}
            project={project}
            triage={project.id === team.default_project_id}
            manages={manages}
          />
        </li>
      ))}
      {projects.length === 0 && (
        <li className="flex h-sidebar-item items-center pl-56 text-small text-text-tertiary max-md:h-44">
          No projects you can see
        </li>
      )}
    </ul>
  );
}

/**
 * "Saved views" (F19, #129): the person's own views by name, each a link to its page with `icon/filter`. The section is
 * hidden until a view exists, so a person who never saves one never sees it.
 */
function SavedViewsSection({ workspace, userId }: { workspace: string; userId: string }) {
  const pathname = usePathname();
  const heading = useId();
  const views = useSavedViews(userId);
  if (views.length === 0) return null;
  return (
    <section aria-labelledby={heading} className="flex shrink-0 flex-col gap-2">
      <h2
        id={heading}
        className="flex h-sidebar-item items-center px-8 text-small-medium text-text-tertiary max-md:h-44"
      >
        Saved views
      </h2>
      <ul className="flex flex-col gap-2">
        {views.map((view) => {
          const href = routes.view(workspace, view.id);
          return (
            <li key={view.id} className="flex flex-col">
              <SidebarItem icon={IconFilter2} label={view.name} href={href} selected={pathname === href} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * "Team views" (P5, #444): the views shared with a team of the person, by name, each a link to its page with the team's
 * name after it. An owner sees the views of every team, like its teams. The person's own shared views are here, not under
 * "Saved views". Hidden until one exists.
 */
function TeamViewsSection({ workspace, userId }: { workspace: string; userId: string }) {
  const pathname = usePathname();
  const heading = useId();
  const views = useTeamViews(userId);
  if (views.length === 0) return null;
  return (
    <section aria-labelledby={heading} className="flex shrink-0 flex-col gap-2">
      <h2
        id={heading}
        className="flex h-sidebar-item items-center px-8 text-small-medium text-text-tertiary max-md:h-44"
      >
        Team views
      </h2>
      <ul className="flex flex-col gap-2">
        {views.map(({ view, team }) => {
          const href = routes.view(workspace, view.id);
          return (
            <li key={view.id} className="flex flex-col">
              <SidebarItem
                icon={IconFilter2}
                label={view.name}
                href={href}
                selected={pathname === href}
                trailing={
                  <span className="max-w-[40%] shrink-0 truncate text-small text-text-tertiary group-hover/sidebar-item:text-text-secondary">
                    <span className="sr-only">, </span>
                    {team.name}
                  </span>
                }
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * On phones the whole drawer scrolls, not the lists inside it, so the teams get the screen's height.
 *
 * The Shell C sidebar (layout.md, "Shell C anatomy"): side padding 12, filling the box it is shown in. The dock
 * (`SidebarDock`, bare on `surface/bg`, 240 wide from 1280 px and 220 below) and the overlay or phone drawer
 * (`SidebarDrawer`) set its width. Top to bottom: the workspace menu and Create issue (in a 44 px row on the header
 * card's center line), Search issues, Inbox (with its unread count, #436) and My issues, the teams with the projects the person can see, and Invite
 * people (owners) with the sync indicator at the bottom.
 *
 * It reads the person's teams, projects and role from the local copy (#91): a private project the person isn't in
 * and an archived project never appear. Create issue opens the create issue form (#105); Search is wired by its own
 * issue (#193); the My issues count by its own. Invite people opens the invite dialog (#98).
 *
 * Keyboard (accessibility.md): every row is a link or a button in the tab order, in visual order, after the skip
 * link and before the header. The workspace menu opens with `Enter` or `Space` and moves with the arrows.
 */
export function Sidebar({ workspace, className }: Props) {
  const pathname = usePathname();
  const teamsHeading = useId();
  const sync = useSyncStatus();
  const refused = useRefusedChange();
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? null;
  const newAssignments = useNewAssignmentCount(userId ?? '');
  const unreadNotifications = useUnreadInboxCount(userId);
  const row = useWorkspace(identity?.workspaceId ?? '');
  const role = useWorkspaceRole(userId);
  const teams = useSidebarTeams(userId);
  // Public teams the person is not in: the way to join them.
  const otherTeams = useQuery(`other-teams:${userId}`, (query) =>
    userId ? selectVisibleTeams(query, userId).length > selectSidebarTeams(query, userId).length : false,
  );
  const manages = isWorkspaceAdmin(role);
  const sidebar = useSidebar();
  const createIssue = useCreateIssue();
  const openSearch = useOpenIssueSearch();
  const viewsBox = useMoreBelow<HTMLDivElement>();
  const teamsBox = useMoreBelow<HTMLElement>();
  // The whole bar scrolls in the phone's drawer and in a short window: the current row is kept in sight there too.
  const bar = useMoreBelow<HTMLElement>();

  return (
    // The bar itself scrolls only in a window too short for its fixed parts (400% zoom).
    <nav
      ref={bar.ref}
      aria-label="Sidebar"
      // On the canvas `surface/hover` can't be seen (1.02:1): the "+" and text buttons hover with the chip fill, as rows do.
      className={cx(
        'relative flex min-w-0 flex-1 flex-col gap-16 overflow-y-auto px-12 [--surface-hover:var(--surface-chip)]',
        className,
      )}
    >
      <div className="flex h-header shrink-0 items-center gap-4">
        <WorkspaceMenu workspace={workspace} name={row?.name ?? workspace} logoId={row?.logo_id} role={role} />
        <IconButton
          icon={IconEdit}
          label="Create issue"
          shortcut="create-issue"
          variant="primary"
          aria-haspopup="dialog"
          onClick={() => {
            sidebar?.setDrawerOpen(false);
            createIssue.open();
          }}
        />
      </div>

      <div className="flex flex-col gap-2">
        <SidebarItem
          icon={IconSearch}
          label="Search issues…"
          shortcut="search"
          onClick={() => {
            // The drawer closes first: it is a modal dialog, and the menu opens over the page, not inside it.
            sidebar?.setDrawerOpen(false);
            openSearch?.();
          }}
        />
        <SidebarItem
          icon={IconBell}
          label="Inbox"
          href={routes.inbox(workspace)}
          selected={isAt(pathname, routes.inbox(workspace))}
          trailing={<CountBadge count={unreadNotifications} label="unread" />}
        />
        <SidebarItem
          icon={IconUserCircle}
          label="My issues"
          href={routes.myIssues(workspace)}
          selected={isAt(pathname, routes.myIssues(workspace))}
          trailing={<CountBadge count={newAssignments} label="new" />}
        />
        <SidebarItem
          icon={IconStack2}
          label="Projects"
          href={routes.projects(workspace)}
          selected={isAt(pathname, routes.projects(workspace))}
        />
        {role !== 'guest' && (
          <SidebarItem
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
          icon={IconFileText}
          label="Documents"
          href={routes.documents(workspace)}
          selected={pathname.startsWith(routes.documents(workspace))}
        />
        <SidebarItem
          icon={IconChartBar}
          label="Insights"
          href={routes.insights(workspace)}
          selected={isAt(pathname, routes.insights(workspace))}
        />
      </div>

      {/*
        The views scroll in a box of their own, capped so that Teams, its sibling, starts in sight however many there
        are. It does not shrink (a short window would squeeze it to nothing), and it takes no more than its views need.
        The scroll boxes and the bar are `relative`: an `sr-only` text is absolute, and would leave an unpositioned box
        and stretch the whole document.
      */}
      <div
        ref={viewsBox.ref}
        onScroll={viewsBox.onScroll}
        data-more={viewsBox.more || undefined}
        data-scrolled={viewsBox.scrolled || undefined}
        className={cx(
          moreBelowFade,
          scrolledEdge,
          'relative -mx-4 -mb-4 flex max-h-[max(96px,30%)] shrink-0 flex-col gap-16 overflow-y-auto px-4 pb-4 empty:hidden max-md:max-h-none max-md:overflow-visible',
        )}
      >
        {userId && <FavoritesSection workspace={workspace} />}
        {userId && <SavedViewsSection workspace={workspace} userId={userId} />}
        {userId && <TeamViewsSection workspace={workspace} userId={userId} />}
      </div>

      <section
        ref={teamsBox.ref}
        onScroll={teamsBox.onScroll}
        data-more={teamsBox.more || undefined}
        data-scrolled={teamsBox.scrolled || undefined}
        aria-labelledby={teamsHeading}
        className={cx(
          moreBelowFade,
          scrolledEdge,
          'relative -mx-4 -mb-4 flex min-h-160 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-4 max-md:min-h-0 max-md:flex-[1_0_auto] max-md:overflow-visible',
        )}
      >
        <div className="flex h-sidebar-item shrink-0 items-center justify-between pr-2 max-md:h-44 max-md:pr-0">
          <h2 id={teamsHeading} className="px-8 text-small-medium text-text-tertiary">
            Teams
          </h2>
          {manages && <CreateTeamButton workspace={workspace} />}
        </div>
        {userId &&
          nestTeams(teams).map(({ team, sub }) => (
            <TeamSection key={team.id} workspace={workspace} team={team} userId={userId} manages={manages} sub={sub} />
          ))}
        {otherTeams && (
          <SidebarItem
            icon={IconUsersGroup}
            label="Browse teams"
            href={routes.teams(workspace)}
            selected={isAt(pathname, routes.teams(workspace))}
          />
        )}
      </section>

      <div className="flex shrink-0 flex-col gap-2">
        <SidebarItem
          icon={IconArchive}
          label="Archive"
          href={routes.archive(workspace)}
          selected={isAt(pathname, routes.archive(workspace)) || isAt(pathname, routes.trash(workspace))}
        />
        {manages && <InviteButton />}
        <SyncIndicator
          state={sync.state}
          stopped={needsReload(sync.stopped)}
          refused={refused}
          // Without a line to show it must not take the column's gap.
          className="empty:hidden"
        />
      </div>
    </nav>
  );
}
