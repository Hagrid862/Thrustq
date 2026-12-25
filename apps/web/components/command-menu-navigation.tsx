'use client';

import { IconBuilding, IconEdit, IconLogout, IconPlus, IconTarget, IconUserPlus } from '@tabler/icons-react';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import type { Command, CommandSource } from '../lib/command-menu/commands';
import {
  navigationCommands,
  selectNavigationTargets,
  workspaceCommand,
  workspaceStep,
} from '../lib/command-menu/navigation';
import { useInviteScope } from '../lib/invitation/scope';
import { createWorkspacePath, routes } from '../lib/routes';
import { useQuery, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { readThemeChoice } from '../lib/theme';
import { openWorkspacePage, useWorkspaces } from '../lib/workspace/use-workspaces';
import { useRegisterCommands } from './command-menu-provider';
import { useCreateIssue } from './create-issue-provider';
import { LazyCreateProjectDialog, LazyCreateTeamDialog } from './lazy-create-dialogs';
import { LazyCreateInitiativeDialog } from './lazy-create-initiative-dialog';
import { LazyInviteDialog } from './lazy-invite-dialog';
import { themeCommand } from './theme-command';
import { useSignOut } from './use-sign-out';

/**
 * Registers the commands every page has (F12, #193): Create issue, Create project, Create team and Invite people
 * (owners, like the sidebar's "+" and "Invite people"), Sign out, and the navigation to My issues, teams, projects,
 * Members and Settings. They read the local copy, so a person is offered what they can see and no more. It renders only
 * the dialogs its commands open.
 * The commands of the page's own issue (#194) and the jump to an issue (#195) register the same way, each from where
 * they can act.
 */
export function WorkspaceCommands({ workspace }: { workspace: string }) {
  const needsConnection = useNeedsConnectionText();
  const router = useRouter();
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? null;
  const role = useWorkspaceRole(userId);
  const targets = useQuery(`command-menu-targets:${userId}:${workspace}`, (query) =>
    userId ? selectNavigationTargets(query, userId, workspace) : { teams: [], projects: [], views: [], favorites: [] },
  );
  const createIssue = useCreateIssue();
  const { online } = useConnectionGuard();
  // Invite people is for the page being shown; Create project starts with that page's team, when it has one.
  const scope = useInviteScope();
  const pageTeamId = scope.kind === 'workspace' ? undefined : scope.teamId;
  const [dialog, setDialog] = useState<'project' | 'team' | 'invite' | 'initiative' | null>(null);
  const { start, dialog: signOutDialog } = useSignOut();
  // `start` is new on every render: the commands read it from here, so they are not registered again each time.
  const signOut = useRef(start);
  signOut.current = start;
  const hasTeams = targets.teams.length > 0;
  const remembered = useWorkspaces();

  const source = useMemo<CommandSource | null>(() => {
    if (!userId) return null;
    const create: Command = {
      id: 'create-issue',
      title: 'Create issue',
      group: 'actions',
      icon: IconEdit,
      shortcut: 'create-issue',
      keywords: ['new', 'add'],
      // The form opens once the menu is gone, so it takes focus instead of the menu giving it back.
      run: (menu) => {
        menu.close();
        menu.afterClose(() => createIssue.open());
      },
    };
    // These need the server, so offline the row says so and does nothing.
    const opens = (
      kind: 'project' | 'team' | 'invite' | 'initiative',
      command: Pick<Command, 'id' | 'title' | 'icon' | 'keywords'>,
    ): Command => ({
      ...command,
      group: 'actions',
      disabledReason: online ? undefined : needsConnection,
      run: (menu) => {
        menu.close();
        menu.afterClose(() => setDialog(kind));
      },
    });
    const createOf = (kind: 'project' | 'team') =>
      opens(kind, { id: `create-${kind}`, title: `Create ${kind}`, icon: IconPlus, keywords: ['new', 'add'] });
    const invite = opens('invite', {
      id: 'invite-people',
      title: 'Invite people',
      icon: IconUserPlus,
      keywords: ['add member'],
    });
    // Every member of the workspace but a guest makes an initiative (#709, #715).
    const initiative = opens('initiative', {
      id: 'create-initiative',
      title: 'Create initiative',
      icon: IconTarget,
      keywords: ['new', 'add', 'goal'],
    });
    const signOutCommand: Command = {
      id: 'sign-out',
      title: 'Sign out',
      group: 'actions',
      icon: IconLogout,
      // It acts on `Enter` without asking: one word (`s` for Settings, `sign` of an issue's title) must not run it.
      titleStartOnly: true,
      minQueryWords: 2,
      run: (menu) => {
        menu.close();
        menu.afterClose(() => void signOut.current());
      },
    };
    const manages = isWorkspaceAdmin(role);
    const guest = role === 'guest';
    const others = (remembered?.workspaces ?? []).filter((row) => row.slug !== workspace);
    const switching: Command[] =
      others.length === 0
        ? []
        : [
            {
              id: 'go:workspace',
              title: 'Switch workspace…',
              group: 'navigation',
              icon: IconBuilding,
              shortcut: 'open.workspace',
              opensStep: true,
              run: () => workspaceStep(others, openWorkspacePage),
            },
            ...others.map((row) => workspaceCommand(row, openWorkspacePage, false)),
          ];
    const newWorkspace: Command[] = remembered?.canCreate
      ? [
          {
            id: 'create-workspace',
            title: 'Create workspace',
            group: 'actions',
            icon: IconPlus,
            keywords: ['new', 'add'],
            run: (menu) => {
              menu.close();
              openWorkspacePage(createWorkspacePath);
            },
          },
        ]
      : [];
    return {
      id: 'workspace',
      commands: [
        create,
        ...(manages ? [...(hasTeams ? [createOf('project')] : []), createOf('team'), invite] : []),
        ...(guest ? [] : [initiative]),
        ...newWorkspace,
        themeCommand(readThemeChoice),
        signOutCommand,
        ...navigationCommands({ workspace, manages, guest, targets, go: (href) => router.push(href) }),
        ...switching,
      ],
    };
  }, [userId, workspace, role, targets, hasTeams, createIssue, router, online, needsConnection, remembered]);

  useRegisterCommands(source);

  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };
  const created = (prefix: string) => router.push(routes.project(workspace, prefix));
  return (
    <>
      <LazyCreateProjectDialog
        open={dialog === 'project'}
        onOpenChange={close}
        teamId={pageTeamId}
        onCreated={created}
      />
      <LazyCreateTeamDialog open={dialog === 'team'} onOpenChange={close} onCreated={created} />
      <LazyCreateInitiativeDialog
        open={dialog === 'initiative'}
        onOpenChange={close}
        onCreated={(id) => router.push(routes.initiative(workspace, id))}
      />
      <LazyInviteDialog open={dialog === 'invite'} onOpenChange={close} scope={scope} />
      {signOutDialog}
    </>
  );
}
