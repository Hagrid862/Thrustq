'use client';

import { useMemo } from 'react';
import { myIssuesViewState } from '../lib/list/view-state';
import { useScopeIssueCount, useSidebarTeams, useStoreStatus } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { EmptyState } from './empty-state';
import { IssueList } from './issue-list';
import { ListActions } from './list-actions';
import { ListStateBody } from './list-state-body';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/** No filter is ever set until the filters panel exists (#122), which replaces this with its own state. */
const noFilters = { active: false, clear: () => {} } as const;

/**
 * My issues (F10, #110), the start page: every issue assigned to the person across the projects they can see, grouped
 * by status like a project's list, with the project in place of the assignee. It reads the local copy only, so an issue
 * assigned on another client appears with the next pull, and one the person lost access to (D9) leaves with it.
 *
 * Issues of an archived project stay: archiving only stops writes (data model), and the person still owns the work. The
 * server refuses their changes. The new-assignment dot is #121.
 *
 * Nothing assigned says so, unless the person is in no team at all: then it says that, and why.
 */
export function MyIssuesView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const userId = identity?.userId;
  const scope = useMemo(() => ({ assigneeId: userId ?? '' }), [userId]);
  const issueCount = useScopeIssueCount(scope);
  const teams = useSidebarTeams(userId);

  const { kind } = myIssuesViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    sync,
    issueCount,
    filtersActive: noFilters.active,
  });

  return (
    <>
      <ShellHeader title="My issues" actions={<ListActions />} />
      <ShellContent>
        <ListStateBody
          state={kind}
          list={<IssueList scope={scope} workspace={workspace} />}
          empty={<EmptyState kind={teams.length === 0 ? 'no-team' : 'my-issues'} />}
          onClearFilters={noFilters.clear}
        />
      </ShellContent>
    </>
  );
}
