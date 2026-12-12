'use client';

import { useMemo } from 'react';
import { teamViewState } from '../lib/list/view-state';
import { useScopeIssueCount, useStoreStatus, useTeamOfPerson } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useCreateIssue } from './create-issue-provider';
import { EmptyState } from './empty-state';
import { IssueList } from './issue-list';
import { ListActions } from './list-actions';
import { ListStateBody } from './list-state-body';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';

/** No filter is ever set until the filters panel exists (#122), which replaces this with its own state. */
const noFilters = { active: false, clear: () => {} } as const;

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The team's id from the address, already checked to be one. */
  teamId: string;
};

/**
 * A team's list (F9, #110): the issues of all the team's projects the person can see, grouped by status like a
 * project's, with the ID's prefix saying which project each one is in. Archived projects' issues stay (they are
 * read-only, not hidden). A team the person isn't in is Not found like one that doesn't exist (D3), once the copy has
 * had its first pull. "+" and the Create issue button start in the team's Triage project.
 */
export function TeamView({ workspace, teamId }: Props) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const createIssue = useCreateIssue();
  const team = useTeamOfPerson(teamId, identity?.userId);
  const userId = identity?.userId;
  const scope = useMemo(() => ({ teamId, viewerId: userId }), [teamId, userId]);
  const issueCount = useScopeIssueCount(scope);

  const { kind } = teamViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    teamFound: team !== undefined,
    sync,
    issueCount,
    filtersActive: noFilters.active,
  });

  if (kind === 'not-found') return <ShellNotFound />;

  const triage = team?.default_project_id;
  return (
    <>
      <ShellHeader title={team?.name ?? 'Team'} actions={<ListActions projectId={triage} />} />
      <ShellContent>
        <ListStateBody
          state={kind}
          list={<IssueList scope={scope} workspace={workspace} />}
          empty={<EmptyState kind="project" onCreateIssue={() => createIssue.open({ projectId: triage })} />}
          onClearFilters={noFilters.clear}
        />
      </ShellContent>
    </>
  );
}
