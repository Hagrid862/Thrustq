'use client';

import { useMemo } from 'react';
import type { FilterField } from '../lib/filters/model';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { teamViewState } from '../lib/list/view-state';
import { useScopeIssueCount, useScopeMatchCount, useStoreStatus, useTeamOfPerson } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useCreateIssue } from './create-issue-provider';
import { EmptyState } from './empty-state';
import { FilterBar } from './filter-bar';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { IssueList } from './issue-list';
import { ListActions } from './list-actions';
import { ListStateBody } from './list-state-body';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';

/** A team's list spans projects, so the project filter belongs to it. */
const FILTER_FIELDS: readonly FilterField[] = ['status', 'priority', 'label', 'assignee', 'project'];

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
  const filterState = useIssueFilters(FILTER_FIELDS);
  const panel = useFiltersPanel();
  const matchingCount = useScopeMatchCount(scope, filterState.filters);

  const { kind } = teamViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    teamFound: team !== undefined,
    sync,
    issueCount,
    filtersActive: filterState.active,
    matchingCount,
  });

  if (kind === 'not-found') return <ShellNotFound />;

  const triage = team?.default_project_id;
  return (
    <FiltersLayout
      panel={
        <FiltersPanel
          state={filterState}
          scope={scope}
          matchCount={matchingCount}
          open={panel.open}
          onClose={panel.close}
        />
      }
    >
      <ShellHeader
        title={team?.name ?? 'Team'}
        actions={
          <ListActions projectId={triage} filters={filterState} onToggleFilters={panel.toggle} panelOpen={panel.open} />
        }
      />
      <ShellContent>
        <ListStateBody
          state={kind}
          list={<IssueList scope={scope} workspace={workspace} filters={filterState.filters} />}
          empty={<EmptyState kind="project" onCreateIssue={() => createIssue.open({ projectId: triage })} />}
          onClearFilters={filterState.clear}
          filterBar={<FilterBar state={filterState} onOpenPanel={panel.show} />}
        />
      </ShellContent>
    </FiltersLayout>
  );
}
