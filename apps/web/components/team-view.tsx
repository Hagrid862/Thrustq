'use client';

import { IconCalendarEvent, IconFileText } from '@tabler/icons-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { useDisplayOptions } from '../lib/display/use-display-options';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { teamViewState } from '../lib/list/view-state';
import { useProjectLayout } from '../lib/project/layout-preference';
import { routes } from '../lib/routes';
import { TEAM_FILTER_FIELDS } from '../lib/saved-views/model';
import { useCyclesOf, useScopeIssueCount, useScopeMatchCount, useStoreStatus, useTeamOfPerson } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useNoBoard } from '../lib/use-phone';
import { useCreateIssue } from './create-issue-provider';
import { DisplayButton } from './display-menu';
import { EmptyState } from './empty-state';
import { FilterBar } from './filter-bar';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { headerLink } from './header-link';
import { Icon } from './icon';
import { IssueList } from './issue-list';
import { LazyIssueBoard } from './lazy-issue-board';
import { ListActions } from './list-actions';
import { ListStateBody } from './list-state-body';
import { ListCsvMenu } from './project-csv-menu';
import { ProjectViews } from './project-header';
import { SaveViewButton } from './save-view-button';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The team's id from the address, already checked to be one. */
  teamId: string;
};

/**
 * A team's page (F9, #110): the issues of all the team's projects the person can see, as a list or, like a project's,
 * a board (#694), grouped by status unless the display options say otherwise, with the ID's prefix saying which project each one is in. Archived projects' issues stay (they are
 * read-only, not hidden). A team the person isn't in is Not found like one that doesn't exist (D3), once the copy has
 * had its first pull. "+" and the Create issue button start in the team's Triage project.
 */
export function TeamView({ workspace, teamId }: Props) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const createIssue = useCreateIssue();
  const team = useTeamOfPerson(teamId, identity?.userId);
  // Cycles turned on, or past ones left from when they were: the sidebar lists only the first.
  const cycles = useCyclesOf(team ? teamId : null);
  const hasCycles = team !== undefined && (team.cycles_enabled || cycles.length > 0);
  const userId = identity?.userId;
  const scope = useMemo(() => ({ teamId, viewerId: userId }), [teamId, userId]);
  const issueCount = useScopeIssueCount(scope);
  const filterState = useIssueFilters(TEAM_FILTER_FIELDS);
  const panel = useFiltersPanel();
  const matchingCount = useScopeMatchCount(scope, filterState.filters);
  const [chosenLayout, setLayout] = useProjectLayout(`team:${teamId}`);
  // Phones have no board (layout.md): the choice stays remembered for the larger window, the list shows meanwhile.
  const layout = useNoBoard() ? 'list' : chosenLayout;
  const display = useDisplayOptions(`team:${teamId}`);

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
  const list =
    layout === 'board' ? (
      <LazyIssueBoard
        scope={scope}
        workspace={workspace}
        filters={filterState.filters}
        create={{ projectId: triage }}
        options={display.options}
        onHiddenColumns={(keys) => display.update({ hidden_columns: keys })}
      />
    ) : (
      <IssueList scope={scope} workspace={workspace} filters={filterState.filters} options={display.options} />
    );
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
        title={team?.name ?? 'Team'}
        layoutSwitch={<ProjectViews layout={layout} onLayoutChange={setLayout} />}
        actions={
          <>
            {hasCycles && (
              <Link
                href={routes.cycles(workspace, teamId)}
                // An icon where the words would take the title's room: a phone, and a header narrowed by a panel.
                className={`${headerLink} gap-6 max-md:size-44 max-md:justify-center max-md:p-0`}
              >
                <Icon as={IconCalendarEvent} />
                <span className="max-lg:sr-only">Cycles</span>
              </Link>
            )}
            {/* The team's and its projects' documents (#710). Phones reach them from the sidebar. */}
            <Link
              href={`${routes.documents(workspace)}?team=${teamId}`}
              className={`${headerLink} gap-6 max-md:hidden`}
            >
              <Icon as={IconFileText} />
              <span className="max-lg:sr-only">Documents</span>
            </Link>
            <ListActions
              projectId={triage}
              filters={filterState}
              onToggleFilters={panel.toggle}
              panelOpen={panel.open}
              display={<DisplayButton display={display} kind="team" layout={layout} onLayoutChange={setLayout} />}
            >
              <ListCsvMenu
                name={team?.name ?? 'team'}
                view={{ scope, options: display.options, filters: filterState.filters }}
              />
            </ListActions>
          </>
        }
      />
      <ShellContent className={layout === 'board' ? 'flex flex-col' : undefined}>
        <ListStateBody
          // A board that nothing matches keeps its columns, each saying "No issues" (F9).
          state={kind === 'no-results' && layout === 'board' ? 'list' : kind}
          list={list}
          empty={<EmptyState kind="project" onCreateIssue={() => createIssue.open({ projectId: triage })} />}
          onClearFilters={filterState.clear}
          filterBar={
            <FilterBar
              inset={layout === 'list'}
              scope={scope}
              state={filterState}
              onOpenPanel={panel.show}
              actions={
                <SaveViewButton
                  workspace={workspace}
                  target={{ scope: 'team', teamId }}
                  filters={filterState.filters}
                  layout={layout}
                  display={display.options}
                />
              }
            />
          }
        />
      </ShellContent>
    </FiltersLayout>
  );
}
