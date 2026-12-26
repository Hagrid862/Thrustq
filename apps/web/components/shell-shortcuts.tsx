'use client';

import { IconKeyboard } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { CommandSource, CommandStep } from '../lib/command-menu/commands';
import {
  favoriteStep,
  type NavigationOptions,
  projectStep,
  selectNavigationTargets,
  teamStep,
  viewStep,
  workspaceStep,
} from '../lib/command-menu/navigation';
import { currentCycleOf, todayOf } from '../lib/cycle/cycles';
import { useInviteScope } from '../lib/invitation/scope';
import { routes } from '../lib/routes';
import { useShortcut } from '../lib/shortcuts/hooks';
import { Query, selectCyclesOf, selectWorkspaceRole, useStore } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { openWorkspacePage, useWorkspaces } from '../lib/workspace/use-workspaces';
import { useOpenCommandStep, useOpenIssueSearch, useRegisterCommands } from './command-menu-provider';
import { ShortcutSheet } from './shortcut-sheet';

/**
 * The shortcuts every page of a workspace has (#699): `?` opens the sheet, `G` then a letter goes to a page and `O`
 * then a letter opens a list in the command menu to pick from. A "team" is the one of the page being shown, else the
 * first the sidebar lists. What the keys need is read from the local copy when they are pressed. It renders the sheet.
 */
export function ShellShortcuts({ workspace }: { workspace: string }) {
  const router = useRouter();
  const store = useStore();
  const userId = useSyncIdentity()?.userId ?? null;
  const scope = useInviteScope();
  // The invite scope names no team on a team's cycle pages; the address does.
  const [, , area, addressTeam] = (usePathname() ?? '').split('/');
  const openStep = useOpenCommandStep();
  const openSearch = useOpenIssueSearch();
  const [sheet, setSheet] = useState(false);

  const source = useMemo<CommandSource>(
    () => ({
      id: 'shortcuts',
      commands: [
        {
          id: 'keyboard-shortcuts',
          title: 'Keyboard shortcuts',
          group: 'actions',
          // Not what `⌘K` then Enter should do: Create issue leads.
          last: true,
          icon: IconKeyboard,
          shortcut: 'help',
          keywords: ['help', 'keys'],
          run: (menu) => {
            menu.close();
            menu.afterClose(() => setSheet(true));
          },
        },
      ],
    }),
    [],
  );
  useRegisterCommands(source);
  useShortcut('help', () => setSheet(true));

  /** The team of the page, else the first of the sidebar's that passes `wanted`. */
  const teamFor = (wanted: (team: SyncRow<'team'>) => boolean = () => true) => {
    if (!userId) return undefined;
    const { teams } = selectNavigationTargets(new Query(store), userId, workspace);
    const teamId = area === 'team' ? addressTeam : scope.kind === 'workspace' ? undefined : scope.teamId;
    const shown = teams.find((team) => team.id === teamId);
    return shown && wanted(shown) ? shown : teams.find(wanted);
  };

  const enabled = userId !== null;
  const go = (href: string) => router.push(href);
  useShortcut('go.inbox', () => go(routes.inbox(workspace)), { enabled });
  useShortcut('go.my-issues', () => go(routes.myIssues(workspace)), { enabled });
  useShortcut(
    'go.triage',
    () => {
      const team = teamFor();
      const triage = team?.default_project_id ? new Query(store).row('project', team.default_project_id) : undefined;
      if (!triage) return toast('You’re not in a team yet.');
      go(routes.project(workspace, triage.prefix));
    },
    { enabled },
  );
  const cycleTeam = () => {
    const team = teamFor((row) => row.cycles_enabled);
    if (!team) toast('No team has cycles turned on.');
    return team;
  };
  useShortcut(
    'go.cycles',
    () => {
      const team = cycleTeam();
      if (team) go(routes.cycles(workspace, team.id));
    },
    { enabled },
  );
  useShortcut(
    'go.current-cycle',
    () => {
      const team = cycleTeam();
      if (!team) return;
      const current = currentCycleOf(selectCyclesOf(new Query(store), team.id), todayOf(Date.now()));
      if (!current) return toast('No cycle is running today.');
      go(routes.cycle(workspace, team.id, current.number));
    },
    { enabled },
  );
  useShortcut(
    'go.settings',
    () => {
      if (!userId) return false;
      const manages = isWorkspaceAdmin(selectWorkspaceRole(new Query(store), userId));
      // Members and guests have no workspace settings: their own page is the one they can change.
      go(manages ? routes.settings(workspace) : routes.profile(workspace));
    },
    { enabled },
  );

  const pick = (step: (options: NavigationOptions) => CommandStep, empty: string) => () => {
    if (!userId || !openStep) return false;
    const query = new Query(store);
    const targets = selectNavigationTargets(query, userId, workspace);
    const next = step({ workspace, manages: isWorkspaceAdmin(selectWorkspaceRole(query, userId)), targets, go });
    if (next.commands.length === 0) return toast(empty);
    openStep(next);
  };
  useShortcut('open.issue', () => openSearch?.(), { enabled: enabled && openSearch !== null });
  useShortcut('open.project', pick(projectStep, 'There is no project to open.'), { enabled });
  useShortcut('open.team', pick(teamStep, 'There is no team to open.'), { enabled });
  useShortcut('open.view', pick(viewStep, 'There is no saved view to open.'), { enabled });
  useShortcut('open.favorite', pick(favoriteStep, 'You have no favorite yet.'), { enabled });
  const remembered = useWorkspaces();
  useShortcut(
    'open.workspace',
    () => {
      const others = (remembered?.workspaces ?? []).filter((row) => row.slug !== workspace);
      if (!openStep) return false;
      if (others.length === 0) return toast('You’re in one workspace.');
      openStep(workspaceStep(others, openWorkspacePage));
    },
    { enabled },
  );

  return <ShortcutSheet open={sheet} onOpenChange={setSheet} />;
}
