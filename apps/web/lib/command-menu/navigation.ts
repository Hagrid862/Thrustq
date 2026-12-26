/**
 * The navigation commands of the command menu (F12, #193): the pages a person can go to. Built from the local copy, so
 * only what they can see is listed (the sidebar's own rules: their teams, or every team for an owner; the projects
 * they can see, not archived). "Invite people" is an action, not a page: it is in `command-menu-navigation.tsx`.
 */
import {
  IconArchive,
  IconBell,
  IconBuilding,
  IconChartBar,
  IconFileText,
  IconFilter2,
  IconInbox,
  IconLayoutDashboard,
  IconSearch,
  IconSettings,
  IconSquareRounded,
  IconStack2,
  IconStar,
  IconTag,
  IconTarget,
  IconTemplate,
  IconTimeline,
  IconTrash,
  IconUserCircle,
  IconUsers,
  IconUsersGroup,
} from '@tabler/icons-react';
import type { SyncRow, WorkspaceRole } from '@thrustq/shared';
import { projectIconColors, projectIconOf } from '../../components/project-icon';
import { type FavoriteEntry, selectFavorites } from '../favorite/select';
import { dashboardHref } from '../insights/model';
import { routes } from '../routes';
import { settingsGroups, settingsHome } from '../settings/pages';
import { type Query, selectSavedViews, selectSidebarProjects, selectTeamViews, selectVisibleTeams } from '../store';
import type { Command, CommandRunContext, CommandStep } from './commands';

export type NavigationView = { id: string; name: string; teamName?: string };
export type NavigationTargets = {
  teams: SyncRow<'team'>[];
  projects: SyncRow<'project'>[];
  /** The person's saved views, then the views shared with their teams: what the sidebar lists. */
  views: NavigationView[];
  /** The person's favorites, in their order. */
  favorites: FavoriteEntry[];
};

/** The teams, projects, views and favorites the sidebar lists for a person. */
export function selectNavigationTargets(query: Query, userId: string, workspace: string): NavigationTargets {
  const teams = selectVisibleTeams(query, userId);
  const views = [
    ...selectSavedViews(query, userId).map(({ id, name }) => ({ id, name })),
    ...selectTeamViews(query, userId).map(({ view, team }) => ({ id: view.id, name: view.name, teamName: team.name })),
  ];
  return {
    teams,
    projects: teams.flatMap((team) => selectSidebarProjects(query, team.id, userId)),
    views,
    favorites: selectFavorites(query, userId, workspace),
  };
}

export type NavigationOptions = {
  workspace: string;
  /** Which pages of Settings there are for the person. A guest has no initiatives either (#715). */
  role: WorkspaceRole | null;
  targets: NavigationTargets;
  /** Opens a page: the router's `push`. */
  go: (href: string) => void;
};

const opener = (go: (href: string) => void, href: string) => (menu: CommandRunContext) => {
  menu.close();
  go(href);
};

function teamCommand({ workspace, go }: NavigationOptions, row: SyncRow<'team'>, inStep: boolean): Command {
  return {
    id: `${inStep ? 'step:' : ''}team:${row.id}`,
    title: inStep ? row.name : `Go to team ${row.name}`,
    group: 'teams',
    icon: IconUsers,
    searchOnly: !inStep,
    run: opener(go, routes.team(workspace, row.id)),
  };
}

function projectCommand(
  { workspace, targets, go }: NavigationOptions,
  row: SyncRow<'project'>,
  inStep: boolean,
): Command {
  return {
    id: `${inStep ? 'step:' : ''}project:${row.id}`,
    title: inStep ? row.name : `Go to project ${row.name}`,
    group: 'projects',
    // The project's own icon and color, as in the sidebar.
    icon:
      !row.icon && targets.teams.some((candidate) => candidate.default_project_id === row.id)
        ? IconInbox
        : projectIconOf(row),
    iconClassName: row.color ? projectIconColors[row.color] : undefined,
    description: targets.teams.find((team) => team.id === row.team_id)?.name,
    keywords: [row.prefix],
    searchOnly: !inStep,
    run: opener(go, routes.project(workspace, row.prefix)),
  };
}

function viewCommand({ workspace, go }: NavigationOptions, view: NavigationView, inStep: boolean): Command {
  return {
    id: `${inStep ? 'step:' : ''}view:${view.id}`,
    title: inStep ? view.name : `Go to view ${view.name}`,
    group: 'views',
    icon: IconFilter2,
    description: view.teamName,
    searchOnly: !inStep,
    run: opener(go, routes.view(workspace, view.id)),
  };
}

/** Another of the person's workspaces (#716). `go` loads the page in full. */
export function workspaceCommand(
  row: { id: string; name: string; slug: string },
  go: (href: string) => void,
  inStep: boolean,
): Command {
  return {
    id: `${inStep ? 'step:' : ''}workspace:${row.id}`,
    title: inStep ? row.name : `Switch to ${row.name}`,
    group: 'navigation',
    icon: IconBuilding,
    keywords: ['workspace'],
    searchOnly: !inStep,
    run: opener(go, routes.myIssues(row.slug)),
  };
}

/** The step "Switch workspace" (`O` then `W`). */
export function workspaceStep(
  rows: readonly { id: string; name: string; slug: string }[],
  go: (href: string) => void,
): CommandStep {
  return {
    title: 'Switch workspace',
    placeholder: 'Find a workspace…',
    commands: rows.map((row) => workspaceCommand(row, go, true)),
  };
}

/** The step "Go to team" (`O` then `T`). */
export function teamStep(options: NavigationOptions): CommandStep {
  return {
    title: 'Go to team',
    placeholder: 'Find a team…',
    commands: options.targets.teams.map((row) => teamCommand(options, row, true)),
  };
}

/** The step "Go to project" (`O` then `P`). */
export function projectStep(options: NavigationOptions): CommandStep {
  return {
    title: 'Go to project',
    placeholder: 'Find a project…',
    commands: options.targets.projects.map((row) => projectCommand(options, row, true)),
  };
}

/** The step "Go to view" (`O` then `V`). */
export function viewStep(options: NavigationOptions): CommandStep {
  return {
    title: 'Go to view',
    placeholder: 'Find a view…',
    commands: options.targets.views.map((view) => viewCommand(options, view, true)),
  };
}

/** The step "Go to favorite" (`O` then `F`). */
export function favoriteStep({ targets, go }: NavigationOptions): CommandStep {
  return {
    title: 'Go to favorite',
    placeholder: 'Find a favorite…',
    commands: targets.favorites.map((entry) => ({
      id: `step:favorite:${entry.targetId}`,
      title: entry.label,
      group: 'navigation',
      icon: IconStar,
      description: entry.detail ?? undefined,
      run: opener(go, entry.href),
    })),
  };
}

/**
 * The root commands: Inbox, My issues, Members, Settings, "Go to team…", "Go to project…" and "Go to view…"
 * (each a step), and, once something is typed, every page of Settings, team, project and view by name.
 */
export function navigationCommands(options: NavigationOptions): Command[] {
  const { workspace, role, targets, go } = options;
  const open = (href: string) => opener(go, href);

  const commands: Command[] = [
    {
      id: 'go:inbox',
      title: 'Go to Inbox',
      group: 'navigation',
      icon: IconBell,
      shortcut: 'go.inbox',
      keywords: ['notifications', 'unread'],
      run: open(routes.inbox(workspace)),
    },
    {
      id: 'go:search',
      title: 'Go to Search',
      group: 'navigation',
      icon: IconSearch,
      keywords: ['find', 'filter', 'results'],
      run: open(routes.search(workspace)),
    },
    {
      id: 'go:my-issues',
      title: 'Go to My issues',
      group: 'navigation',
      icon: IconUserCircle,
      shortcut: 'go.my-issues',
      keywords: ['assigned', 'mine'],
      run: open(routes.myIssues(workspace)),
    },
    {
      id: 'go:documents',
      title: 'Go to Documents',
      group: 'navigation',
      icon: IconFileText,
      keywords: ['docs', 'pages', 'notes', 'specs'],
      run: open(routes.documents(workspace)),
    },
    {
      id: 'go:insights',
      title: 'Go to Insights',
      group: 'navigation',
      icon: IconChartBar,
      keywords: ['analytics', 'charts', 'cycle time', 'lead time', 'throughput', 'burn-up', 'reports'],
      run: open(routes.insights(workspace)),
    },
    {
      id: 'go:dashboard',
      title: 'Go to Dashboard',
      group: 'navigation',
      icon: IconLayoutDashboard,
      keywords: ['charts', 'insights'],
      run: open(dashboardHref(workspace)),
    },
    {
      id: 'go:archive',
      title: 'Go to Archive',
      group: 'navigation',
      icon: IconArchive,
      keywords: ['archived'],
      run: open(routes.archive(workspace)),
    },
    {
      id: 'go:trash',
      title: 'Go to Trash',
      group: 'navigation',
      icon: IconTrash,
      keywords: ['deleted', 'restore'],
      run: open(routes.trash(workspace)),
    },
    {
      id: 'go:labels',
      title: 'Go to Labels',
      group: 'navigation',
      icon: IconTag,
      keywords: ['tags', 'label groups'],
      run: open(routes.labels(workspace)),
    },
    {
      id: 'go:templates',
      title: 'Go to Templates',
      group: 'navigation',
      icon: IconTemplate,
      keywords: ['recurring', 'repeat'],
      run: open(routes.templates(workspace)),
    },
  ];
  if (targets.teams.length > 0) {
    commands.push({
      id: 'go:team',
      title: 'Go to team…',
      group: 'navigation',
      icon: IconUsers,
      shortcut: 'open.team',
      opensStep: true,
      run: () => teamStep(options),
    });
  }
  if (targets.projects.length > 0) {
    commands.push({
      id: 'go:project',
      title: 'Go to project…',
      group: 'navigation',
      icon: IconSquareRounded,
      shortcut: 'open.project',
      opensStep: true,
      run: () => projectStep(options),
    });
  }
  if (targets.views.length > 0) {
    commands.push({
      id: 'go:view',
      title: 'Go to view…',
      group: 'navigation',
      icon: IconFilter2,
      shortcut: 'open.view',
      opensStep: true,
      run: () => viewStep(options),
    });
  }
  if (targets.favorites.length > 0) {
    commands.push({
      id: 'go:favorite',
      title: 'Go to favorite…',
      group: 'navigation',
      icon: IconStar,
      shortcut: 'open.favorite',
      opensStep: true,
      run: () => favoriteStep(options),
    });
  }
  // After "Go to project…", so typing "project" and Enter still opens that step.
  commands.push({
    id: 'go:projects',
    title: 'Go to Projects',
    group: 'navigation',
    icon: IconStack2,
    keywords: ['roadmap'],
    run: open(routes.projects(workspace)),
  });
  const initiativePages: Command[] = [
    {
      id: 'go:initiatives',
      title: 'Go to Initiatives',
      group: 'navigation',
      icon: IconTarget,
      keywords: ['goals', 'roadmap'],
      run: open(routes.initiatives(workspace)),
    },
    {
      id: 'go:timeline',
      title: 'Go to Timeline',
      group: 'navigation',
      icon: IconTimeline,
      keywords: ['roadmap', 'gantt', 'milestones'],
      run: open(routes.timeline(workspace)),
    },
  ];
  if (role !== 'guest') commands.push(...initiativePages);
  commands.push({
    id: 'go:members',
    title: 'Go to Members',
    group: 'navigation',
    icon: IconUsers,
    keywords: ['people'],
    run: open(routes.members(workspace)),
  });
  commands.push({
    id: 'go:teams',
    title: 'Go to Teams',
    group: 'navigation',
    icon: IconUsersGroup,
    keywords: ['join', 'leave'],
    run: open(routes.teams(workspace)),
  });
  commands.push({
    id: 'go:settings',
    title: 'Go to Settings',
    group: 'navigation',
    icon: IconSettings,
    shortcut: 'go.settings',
    keywords: ['preferences', 'account'],
    run: open(settingsHome(workspace, role)),
  });
  // The other pages of Settings, found by name: the pages above that are in Settings too keep their places.
  const listed = new Set(commands.map((command) => command.id));
  for (const page of settingsGroups(workspace, role).flatMap((group) => group.pages)) {
    if (listed.has(`go:${page.id}`)) continue;
    commands.push({
      id: `go:${page.id}`,
      title: `Go to ${page.label}`,
      group: 'navigation',
      icon: page.icon,
      keywords: page.keywords,
      searchOnly: true,
      run: open(page.href),
    });
  }
  return [
    ...commands,
    ...targets.teams.map((row) => teamCommand(options, row, false)),
    ...targets.projects.map((row) => projectCommand(options, row, false)),
    ...targets.views.map((view) => viewCommand(options, view, false)),
  ];
}
