'use client';

import { DEFAULT_DISPLAY_OPTIONS, type DisplayOptions } from '@thrustq/shared';
import { useMemo } from 'react';
import { useMarkAllSeen } from '../lib/assignment/use-mark-seen';
import { useDisplayOptions } from '../lib/display/use-display-options';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { MY_ISSUES_TABS, useMyIssuesTab } from '../lib/list/my-issues-tab';
import { myIssuesViewState } from '../lib/list/view-state';
import { useProjectLayout } from '../lib/project/layout-preference';
import { MY_ISSUES_FILTER_FIELDS } from '../lib/saved-views/model';
import {
  type IssueScope,
  useScopeIssueCount,
  useScopeMatchCount,
  useSidebarTeams,
  useStorePartial,
  useStoreStatus,
} from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useMediaQuery } from '../lib/use-media-query';
import { useNoBoard, usePhone } from '../lib/use-phone';
import { DisplayButton } from './display-menu';
import { EmptyState } from './empty-state';
import { FilterBar } from './filter-bar';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { IssueList } from './issue-list';
import { LazyIssueBoard } from './lazy-issue-board';
import { ListActions } from './list-actions';
import { ListStateBody } from './list-state-body';
import { MarkAllSeenAnnouncement, MarkAllSeenButton, useMarkAllSeenCommand } from './mark-all-seen';
import { ListCsvMenu } from './project-csv-menu';
import { ProjectViews } from './project-header';
import { SaveViewButton } from './save-view-button';
import { SegmentedControl } from './segmented-control';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/** "Activity" shows what moved last first, until the person orders it another way. */
const ACTIVITY_DISPLAY: DisplayOptions = { ...DEFAULT_DISPLAY_OPTIONS, order_by: 'updated' };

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
 *
 * Besides "Assigned" it has "Created", "Subscribed" and "Activity" (what the person changed or commented on), named by
 * `?tab=` (#704). The dots, "Mark all as seen" and "Save view" belong to the assigned ones.
 */
export function MyIssuesView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const partial = useStorePartial();
  const sync = useSyncStatus();
  const userId = identity?.userId;
  const [tab, setTab] = useMyIssuesTab();
  const assigned = tab === 'assigned';
  const scope = useMemo<IssueScope>(
    () => (tab === 'assigned' ? { assigneeId: userId ?? '' } : { tab, userId: userId ?? '' }),
    [tab, userId],
  );
  const create = assigned ? { assigneeId: userId } : undefined;
  const issueCount = useScopeIssueCount(scope);
  const filterState = useIssueFilters(MY_ISSUES_FILTER_FIELDS);
  const panel = useFiltersPanel();
  const matchingCount = useScopeMatchCount(scope, filterState.filters);
  const teams = useSidebarTeams(userId);
  const markAll = useMarkAllSeen();
  useMarkAllSeenCommand(assigned ? markAll : { ...markAll, visible: false });
  const [chosenLayout, setLayout] = useProjectLayout('my-issues');
  const layout = useNoBoard() ? 'list' : chosenLayout;
  const phone = usePhone();
  // The tabs are in the header where it has room for them beside the rest, else in a row over the list.
  const inHeader = useMediaQuery('(min-width: 1280px)', true);
  const tabs = (
    <SegmentedControl label="Which issues" options={MY_ISSUES_TABS} value={tab} onValueChange={setTab} tabs />
  );
  const display = useDisplayOptions(
    tab === 'activity' ? 'my-issues:activity' : 'my-issues',
    tab === 'activity' ? ACTIVITY_DISPLAY : null,
  );

  const { kind } = myIssuesViewState({
    identified: identity !== null,
    // These two read comments and Activity, which load after the rest: until then the list would look short or empty.
    storeReady: storeStatus === 'ready' && !(partial && (tab === 'subscribed' || tab === 'activity')),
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
        pages={inHeader ? tabs : undefined}
        actions={
          <ListActions
            filters={filterState}
            onToggleFilters={panel.toggle}
            panelOpen={panel.open}
            // A phone has no room for it in the header: it is at the end of the tabs' row.
            leading={assigned && !phone ? <MarkAllSeenButton markAll={markAll} /> : null}
            display={<DisplayButton display={display} kind="mine" layout={layout} onLayoutChange={setLayout} />}
          >
            <ListCsvMenu
              name={assigned ? 'my-issues' : `my-${tab}`}
              view={{ scope, options: display.options, filters: filterState.filters }}
            />
          </ListActions>
        }
        views={<ProjectViews layout={layout} onLayoutChange={setLayout} />}
      />
      <MarkAllSeenAnnouncement markAll={markAll} />
      <ShellContent className={layout === 'board' ? 'flex flex-col' : undefined}>
        {!inHeader && (
          <div className="flex shrink-0 items-center justify-between gap-8 px-8 py-8">
            <div className="flex min-w-0 overflow-x-auto">{tabs}</div>
            {phone && assigned && <MarkAllSeenButton markAll={markAll} />}
          </div>
        )}
        <ListStateBody
          // A board that nothing matches keeps its columns, each saying "No issues" (F9).
          state={kind === 'no-results' && layout === 'board' ? 'list' : kind}
          list={
            layout === 'board' ? (
              <LazyIssueBoard
                scope={scope}
                workspace={workspace}
                filters={filterState.filters}
                create={create}
                options={display.options}
                onHiddenColumns={(keys) => display.update({ hidden_columns: keys })}
              />
            ) : (
              <IssueList
                scope={scope}
                workspace={workspace}
                filters={filterState.filters}
                options={display.options}
                create={create}
              />
            )
          }
          empty={<EmptyState kind={teams.length === 0 ? 'no-team' : assigned ? 'my-issues' : `my-${tab}`} />}
          onClearFilters={filterState.clear}
          filterBar={
            <FilterBar
              inset={layout === 'list'}
              scope={scope}
              state={filterState}
              onOpenPanel={panel.show}
              // A saved view of "My issues" is of the assigned ones.
              actions={
                assigned && (
                  <SaveViewButton
                    workspace={workspace}
                    target={{ scope: 'my_issues' }}
                    filters={filterState.filters}
                    layout={layout}
                    display={display.options}
                  />
                )
              }
            />
          }
        />
      </ShellContent>
    </FiltersLayout>
  );
}
