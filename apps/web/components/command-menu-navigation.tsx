'use client';

import { IconEdit } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import type { Command, CommandSource } from '../lib/command-menu/commands';
import { navigationCommands, selectNavigationTargets } from '../lib/command-menu/navigation';
import { useQuery, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useRegisterCommands } from './command-menu-provider';
import { useCreateIssue } from './create-issue-provider';

/**
 * Registers the commands every page has (F12, #193): Create issue and the navigation to My issues, teams, projects,
 * Members and Settings. They read the local copy, so a person is offered what they can see and no more. Renders nothing.
 * The commands of the page's own issue (#194) and the jump to an issue (#195) register the same way, each from where
 * they can act.
 */
export function WorkspaceCommands({ workspace }: { workspace: string }) {
  const router = useRouter();
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? null;
  const role = useWorkspaceRole(userId);
  const targets = useQuery(`command-menu-targets:${userId}`, (query) =>
    userId ? selectNavigationTargets(query, userId) : { teams: [], projects: [] },
  );
  const createIssue = useCreateIssue();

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
    return {
      id: 'workspace',
      commands: [
        create,
        ...navigationCommands({ workspace, owner: role === 'owner', targets, go: (href) => router.push(href) }),
      ],
    };
  }, [userId, workspace, role, targets, createIssue, router]);

  useRegisterCommands(source);
  return null;
}
