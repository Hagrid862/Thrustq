/**
 * The navigation commands of the command menu (F12, #193): the pages a person can go to. Built from the local copy, so
 * only what they can see is listed (the sidebar's own rules: their teams, or every team for an owner; the projects
 * they can see, not archived). "Invite people" is an action, not a page: it is in `command-menu-navigation.tsx`.
 */
import {
  IconArchive,
  IconBell,
  IconInbox,
  IconSettings,
  IconSquareRounded,
  IconStack2,
  IconTag,
  IconTrash,
  IconUserCircle,
  IconUsers,
} from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { routes } from '../routes';
import { type Query, selectSidebarProjects, selectSidebarTeams } from '../store';
import type { Command, CommandRunContext, CommandStep } from './commands';

export type NavigationTargets = { teams: SyncRow<'team'>[]; projects: SyncRow<'project'>[] };

/** The teams and projects the sidebar lists for a person. */
export function selectNavigationTargets(query: Query, userId: string): NavigationTargets {
  const teams = selectSidebarTeams(query, userId);
  return { teams, projects: teams.flatMap((team) => selectSidebarProjects(query, team.id, userId)) };
}

type Options = {
  workspace: string;
  owner: boolean;
  targets: NavigationTargets;
  /** Opens a page: the router's `push`. */
  go: (href: string) => void;
};

/**
 * The root commands: Inbox, My issues, Members, Settings (owners), "Go to team…" and "Go to project…" (each a step), and,
 * once something is typed, every team and project by name.
 */
export function navigationCommands({ workspace, owner, targets, go }: Options): Command[] {
  const open = (href: string) => (menu: CommandRunContext) => {
    menu.close();
    go(href);
  };
  const teamName = new Map(targets.teams.map((team) => [team.id, team.name]));

  const team = (row: SyncRow<'team'>, inStep: boolean): Command => ({
    id: `${inStep ? 'step:' : ''}team:${row.id}`,
    title: inStep ? row.name : `Go to team ${row.name}`,
    group: 'teams',
    icon: IconUsers,
    searchOnly: !inStep,
    run: open(routes.team(workspace, row.id)),
  });
  const project = (row: SyncRow<'project'>, inStep: boolean): Command => ({
    id: `${inStep ? 'step:' : ''}project:${row.id}`,
    title: inStep ? row.name : `Go to project ${row.name}`,
    group: 'projects',
    icon: targets.teams.some((candidate) => candidate.default_project_id === row.id) ? IconInbox : IconSquareRounded,
    description: teamName.get(row.team_id),
    keywords: [row.prefix],
    searchOnly: !inStep,
    run: open(routes.project(workspace, row.prefix)),
  });

  const step = (title: string, placeholder: string, commands: Command[]): CommandStep => ({
    title,
    placeholder,
    commands,
  });

  const commands: Command[] = [
    {
      id: 'go:inbox',
      title: 'Go to Inbox',
      group: 'navigation',
      icon: IconBell,
      keywords: ['notifications', 'unread'],
      run: open(routes.inbox(workspace)),
    },
    {
      id: 'go:my-issues',
      title: 'Go to My issues',
      group: 'navigation',
      icon: IconUserCircle,
      keywords: ['assigned', 'mine'],
      run: open(routes.myIssues(workspace)),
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
  ];
  if (targets.teams.length > 0) {
    commands.push({
      id: 'go:team',
      title: 'Go to team…',
      group: 'navigation',
      icon: IconUsers,
      opensStep: true,
      run: () =>
        step(
          'Go to team',
          'Find a team…',
          targets.teams.map((row) => team(row, true)),
        ),
    });
  }
  if (targets.projects.length > 0) {
    commands.push({
      id: 'go:project',
      title: 'Go to project…',
      group: 'navigation',
      icon: IconSquareRounded,
      opensStep: true,
      run: () =>
        step(
          'Go to project',
          'Find a project…',
          targets.projects.map((row) => project(row, true)),
        ),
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
  commands.push({
    id: 'go:members',
    title: 'Go to Members',
    group: 'navigation',
    icon: IconUsers,
    keywords: ['people'],
    run: open(routes.members(workspace)),
  });
  if (owner) {
    commands.push({
      id: 'go:settings',
      title: 'Go to Settings',
      group: 'navigation',
      icon: IconSettings,
      keywords: ['workspace'],
      run: open(routes.settings(workspace)),
    });
  }
  return [
    ...commands,
    ...targets.teams.map((row) => team(row, false)),
    ...targets.projects.map((row) => project(row, false)),
  ];
}
