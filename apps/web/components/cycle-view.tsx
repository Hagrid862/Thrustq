'use client';

import { IconPlaylistAdd } from '@tabler/icons-react';
import { useMemo } from 'react';
import { cycleStage, todayOf } from '../lib/cycle/cycles';
import { useDisplayOptions } from '../lib/display/use-display-options';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { useNow } from '../lib/issue/use-now';
import { teamViewState } from '../lib/list/view-state';
import { useProjectLayout } from '../lib/project/layout-preference';
import { CYCLE_PAGE_FILTER_FIELDS } from '../lib/saved-views/model';
import {
  useCycleByNumber,
  useScopeIssueCount,
  useScopeMatchCount,
  useStoreStatus,
  useTeamOfPerson,
} from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useNoBoard } from '../lib/use-phone';
import { useAddToCycle } from './add-to-cycle';
import { useCreateIssue } from './create-issue-provider';
import { CycleDetailsButton } from './cycle-details-button';
import { CycleBreadcrumb } from './cycle-header';
import { DisplayButton } from './display-menu';
import { EmptyState } from './empty-state';
import { FavoriteButton } from './favorite-button';
import { FilterBar } from './filter-bar';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { IconButton } from './icon-button';
import { IssueList } from './issue-list';
import { LazyIssueBoard } from './lazy-issue-board';
import { ListActions } from './list-actions';
import { ListStateBody } from './list-state-body';
import { ListCsvMenu } from './project-csv-menu';
import { ProjectViews } from './project-header';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The team's id from the address, already checked to be one. */
  teamId: string;
  /** The cycle's number from the address, already checked to be a positive whole number. */
  number: number;
};

/**
 * A cycle's page (P1, #427): the team's issues in the cycle, as the generic list or the board, with the usual filters
 * and, in the header, the cycle's dates and its progress, done out of total. Both layouts span the projects of the team:
 * each row and card names its own project in its ID.
 *
 * Everything is read from the local copy, so a visit never waits for the network. A team the person isn't in and a
 * number the team has no cycle for are Not found alike, once the copy has had its first pull. The page does not depend
 * on the team having cycles turned on: the current and the past cycles stay readable when an owner turns them off (P3).
 * The scope names the person, so issues of a private project they can't see are neither listed nor counted (P2).
 *
 * The layout is remembered per team, in this browser, like a project's. "+" and Create issue start in the team's Triage
 * project, in this cycle unless it is over (no rule says an issue should join a cycle that has ended).
 */
export function CycleView({ workspace, teamId, number }: Props) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const createIssue = useCreateIssue();
  const userId = identity?.userId;
  const team = useTeamOfPerson(teamId, userId);
  const cycle = useCycleByNumber(teamId, number);
  // The cycle of a team the person may open: a cycle row of any other team is never shown.
  const shown = team && cycle?.team_id === team.id ? cycle : undefined;
  const scope = useMemo(() => ({ cycleId: shown?.id ?? '', viewerId: userId }), [shown?.id, userId]);
  const issueCount = useScopeIssueCount(scope);
  const filterState = useIssueFilters(CYCLE_PAGE_FILTER_FIELDS);
  const panel = useFiltersPanel();
  const matchingCount = useScopeMatchCount(scope, filterState.filters);
  const [chosenLayout, setLayout] = useProjectLayout(`cycle:${teamId}`);
  // Phones have no board (layout.md): the choice stays remembered for the larger window, the list shows meanwhile.
  const layout = useNoBoard() ? 'list' : chosenLayout;
  const display = useDisplayOptions(`cycle:${teamId}`);
  const today = todayOf(useNow());
  // Nothing is added to a cycle that is over, nor to one of a team that has turned cycles off (as in the picker).
  const takesIssues = shown !== undefined && team?.cycles_enabled === true && cycleStage(shown, today) !== 'past';
  const addIssues = useAddToCycle(takesIssues ? shown : undefined);

  const { kind } = teamViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    teamFound: shown !== undefined,
    sync,
    issueCount,
    filtersActive: filterState.active,
    matchingCount,
  });

  if (kind === 'not-found') return <ShellNotFound />;

  const triage = team?.default_project_id;
  const over = shown ? cycleStage(shown, today) === 'past' : false;
  const create = { projectId: triage, cycleId: shown && !over ? shown.id : undefined };
  const list =
    shown &&
    (layout === 'board' ? (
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
    ));

  return (
    <FiltersLayout
      panel={
        shown && (
          <FiltersPanel
            state={filterState}
            scope={scope}
            matchCount={matchingCount}
            open={panel.open}
            onClose={panel.close}
            onOpen={panel.show}
          />
        )
      }
    >
      <ShellHeader
        title={shown ? <CycleBreadcrumb workspace={workspace} team={team} cycle={shown} /> : 'Cycle'}
        views={shown && <ProjectViews layout={layout} onLayoutChange={setLayout} />}
        actions={
          <ListActions
            projectId={triage}
            cycleId={create.cycleId}
            filters={filterState}
            onToggleFilters={panel.toggle}
            panelOpen={panel.open}
            leading={
              shown && (
                <>
                  {addIssues.open && (
                    <IconButton
                      icon={IconPlaylistAdd}
                      label="Add issues to cycle"
                      aria-haspopup="dialog"
                      // Under 400 px the header has no room for it: the command menu and the empty page offer it.
                      className="max-[400px]:hidden max-md:size-11"
                      onClick={addIssues.open}
                    />
                  )}
                  <CycleDetailsButton cycle={shown} />
                </>
              )
            }
            display={<DisplayButton display={display} kind="cycle" layout={layout} onLayoutChange={setLayout} />}
          >
            {shown && <FavoriteButton kind="cycle" targetId={shown.id} />}
            {shown && (
              <ListCsvMenu
                // Under 400 px the header has no room for a fifth button (e2e/sync-indicator).
                className="max-[400px]:hidden"
                name={`${team?.name ?? 'team'} cycle ${shown.number}`}
                view={{ scope, options: display.options, filters: filterState.filters }}
              />
            )}
          </ListActions>
        }
      />
      <ShellContent className={layout === 'board' ? 'flex flex-col' : undefined}>
        <ListStateBody
          // A board that nothing matches keeps its six columns, each saying "No issues" (F9): the bar's "Clear filters" is the way out.
          state={kind === 'no-results' && layout === 'board' ? 'list' : kind}
          list={list}
          empty={
            <EmptyState kind="cycle" onCreateIssue={() => createIssue.open(create)} onAddIssues={addIssues.open} />
          }
          onClearFilters={filterState.clear}
          filterBar={<FilterBar scope={scope} state={filterState} onOpenPanel={panel.show} />}
        />
      </ShellContent>
      {addIssues.dialog}
    </FiltersLayout>
  );
}
