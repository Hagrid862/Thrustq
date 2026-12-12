'use client';

import { hasIssueNumber } from '@thrustq/shared';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { searchIssues } from '../lib/issue/search';
import { routes } from '../lib/routes';
import { Query, useStore } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useRegisterCommands } from './command-menu-provider';
import { StatusIcon } from './status-icon';

/**
 * Registers the jump to an issue (F12, #195): once something is typed, the issues of the local copy whose title or
 * ID match it are listed under "Issues" (status icon, ID, title), and `Enter` opens the issue. The search
 * (`searchIssues`) reads the copy when the query changes, so it works offline and lists what the person may see and
 * no more; it lists at most `ISSUE_JUMP_LIMIT` issues, because the menu's list isn't virtualized and the full search
 * is #118. An issue the server hasn't numbered yet opens by its UUID, like the list does. Renders nothing.
 */
export function IssueJumpCommands({ workspace }: { workspace: string }) {
  const router = useRouter();
  const store = useStore();
  const userId = useSyncIdentity()?.userId ?? null;

  const source = useMemo<CommandSource | null>(() => {
    if (!userId) return null;
    return {
      id: 'issue-jump',
      commands: [],
      search: (text) =>
        searchIssues(new Query(store), userId, text).map(({ issue, key }) => ({
          id: `issue:${issue.id}`,
          title: issue.title,
          reference: key,
          group: 'issues',
          leading: <StatusIcon status={issue.status} />,
          run: (menu) => {
            menu.close();
            router.push(routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id));
          },
        })),
    };
  }, [store, userId, workspace, router]);

  useRegisterCommands(source);
  return null;
}
