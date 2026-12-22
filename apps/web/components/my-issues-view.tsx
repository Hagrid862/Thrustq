'use client';

import { useMemo } from 'react';
import { useMarkAllSeen } from '../lib/assignment/use-mark-seen';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { myIssuesViewState } from '../lib/list/view-state';
import { MY_ISSUES_FILTER_FIELDS } from '../lib/saved-views/model';
import { useScopeIssueCount, useScopeMatchCount, useSidebarTeams, useStoreStatus } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { EmptyState } from './empty-state';
import { FilterBar } from './filter-bar';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { IssueList } from './issue-list';
import { ListActions } from './list-actions';
import { ListStateBody } from './list-state-body';
import { MarkAllSeenAnnouncement, MarkAllSeenButton, useMarkAllSeenCommand } from './mark-all-seen';
import { SaveViewButton } from './save-view-button';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/**
 * My issues (F10, #110), the start page: every issue assigned to the person across the projects they can see, grouped
 * by status like a project's list, with the project in place of the assignee. It reads the local copy only, so an issue
 * assigned on another client appears with the next pull, and one the person lost access to (D9) leaves with it.
 *
 * Issues of an archived project stay: archiving only stops writes (data model), and the person still owns the work. The
 * server refuses their changes.
 *
 * A new assignment (F16, D24) has a dot on its row and counts in the sidebar. "Mark all as seen" is a text button left
 * of Filter and a `⌘K` command, both only while something is unseen; opening an issue marks that one (the issue page).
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
  const filterState = useIssueFilters(MY_ISSUES_FILTER_FIELDS);
  const panel = useFiltersPanel();
  const matchingCount = useScopeMatchCount(scope, filterState.filters);
  const teams = useSidebarTeams(userId);
  const markAll = useMarkAllSeen();
  useMarkAllSeenCommand(markAll);

  const { kind } = myIssuesViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    sync,
    issueCount,
    filtersActive: filterState.active,
    matchingCount,
  });

  return (
    <FiltersLayout
      panel={
        <FiltersPanel
          state={filterState}
          scope={scope}
          matchCount={matchingCount}
          open={panel.open}
          onClose={panel.close}
          onOpen={panel.show}
        />
      }
    >
      <ShellHeader
        title="My issues"
        actions={
          <ListActions
            filters={filterState}
            onToggleFilters={panel.toggle}
            panelOpen={panel.open}
            leading={<MarkAllSeenButton markAll={markAll} />}
          />
        }
      />
      <MarkAllSeenAnnouncement markAll={markAll} />
      <ShellContent>
        <ListStateBody
          state={kind}
          list={<IssueList scope={scope} workspace={workspace} filters={filterState.filters} />}
          empty={<EmptyState kind={teams.length === 0 ? 'no-team' : 'my-issues'} />}
          onClearFilters={filterState.clear}
          filterBar={
            <FilterBar
              state={filterState}
              onOpenPanel={panel.show}
              actions={
                <SaveViewButton
                  workspace={workspace}
                  target={{ scope: 'my_issues' }}
                  filters={filterState.filters}
                  layout="list"
                />
              }
            />
          }
        />
      </ShellContent>
    </FiltersLayout>
  );
}
