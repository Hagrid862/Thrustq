'use client';

import type { DisplayOptions } from '@thrustq/shared';
import { type ReactNode, useMemo } from 'react';
import { useDisplayOptions } from '../lib/display/use-display-options';
import type { IssueFilters } from '../lib/filters/model';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { type ProjectLayout, useProjectLayout } from '../lib/project/layout-preference';
import { type ProjectViewState, projectViewState } from '../lib/project/view-state';
import { PROJECT_FILTER_FIELDS } from '../lib/saved-views/model';
import { useProjectByPrefix, useProjectIssueCount, useRow, useScopeMatchCount, useStoreStatus } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useNoBoard } from '../lib/use-phone';
import { useCreateIssue } from './create-issue-provider';
import { DisplayButton } from './display-menu';
import { EmptyState } from './empty-state';
import { FavoriteButton } from './favorite-button';
import { FilterBar } from './filter-bar';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { FirstRunEmptyState } from './first-run-empty-state';
import { ListStateBody } from './list-state-body';
import { ProjectBoard } from './project-board';
import { ProjectCsvMenu } from './project-csv-menu';
import { ProjectActions, ProjectBreadcrumb, ProjectTabs, ProjectViews } from './project-header';
import { ProjectIssueList } from './project-issue-list';
import { SaveViewButton } from './save-view-button';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';

type BodyProps = {
  state: ProjectViewState['kind'];
  projectId: string | undefined;
  /** The workspace slug of the address: the rows' links. */
  workspace: string;
  /** Empties the filters; the no-results state's one action. */
  onClearFilters: () => void;
  /** The filters (#198): the issues that show, in the list and on the board. */
  filters?: IssueFilters;
  /** The filter bar, above the list or the board and the no-results line. */
  filterBar?: ReactNode;
  /** The issues as the list (default) or the board. Only read when there are issues to show. */
  layout?: ProjectLayout;
  /** The display options (#694), and where the board saves its hidden columns. */
  options?: DisplayOptions;
  onHiddenColumns?: (keys: string[]) => void;
};

/** The content card of a project's view: the list, or what stands in for it. `not-found` is the whole page, not here. */
export function ProjectBody({
  state,
  projectId,
  workspace,
  onClearFilters,
  filters,
  filterBar,
  layout = 'list',
  options,
  onHiddenColumns,
}: BodyProps) {
  const createIssue = useCreateIssue();
  const list = !projectId ? null : layout === 'board' ? (
    <ProjectBoard
      projectId={projectId}
      workspace={workspace}
      filters={filters}
      options={options}
      onHiddenColumns={onHiddenColumns}
    />
  ) : (
    <ProjectIssueList projectId={projectId} workspace={workspace} filters={filters} options={options} />
  );
  return (
    <ListStateBody
      // A board that nothing matches keeps its six columns, each saying "No issues" (F9): the bar's "Clear filters" is the way out.
      state={state === 'no-results' && layout === 'board' ? 'list' : state}
      list={list}
      empty={<EmptyState kind="project" onCreateIssue={() => createIssue.open({ projectId })} />}
      onClearFilters={onClearFilters}
      filterBar={filterBar}
    />
  );
}

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The project prefix of the address, already checked to be one. */
  prefix: string;
  /** The page was opened right after the workspace was created (F1 step 7): its empty state hints at Create project too. */
  firstRun?: boolean;
};

/**
 * A project's view (F9, #189): the header card, and in the content card the issue list or the state that stands in
 * for it. `projectViewState` decides which; the rows are `ProjectIssueList` (#190) or, as a board, `ProjectBoard`
 * (#111), by the layout the person chose for this project (remembered in this browser).
 *
 * The project comes from the local copy, so a visit never waits for the network once the copy is read. A project the
 * person can't see is Not found like one that doesn't exist (D3), but only once the copy has had its first pull: before
 * that the row may still be on its way, and the skeleton shows (after 150 ms, never for cached data).
 */
export function ProjectView({ workspace, prefix, firstRun = false }: Props) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const project = useProjectByPrefix(prefix, identity?.userId);
  const issueCount = useProjectIssueCount(project?.id);
  const team = useRow('team', project?.team_id);
  const filterState = useIssueFilters(PROJECT_FILTER_FIELDS);
  const panel = useFiltersPanel();
  const scope = useMemo(() => ({ projectId: project?.id ?? '' }), [project?.id]);
  const matchingCount = useScopeMatchCount(scope, filterState.filters);
  const [chosenLayout, setLayout] = useProjectLayout(project?.id);
  // Phones have no board (layout.md): the choice stays remembered for the larger window, the list shows meanwhile.
  // A narrow window with a mouse (a laptop at 200% zoom) is not a phone and keeps it.
  const layout = useNoBoard() ? 'list' : chosenLayout;
  const display = useDisplayOptions(project && `project:${project.id}`);

  const { kind } = projectViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    projectFound: project !== undefined,
    sync,
    issueCount,
    filtersActive: filterState.active,
    matchingCount,
  });

  if (kind === 'not-found') return <ShellNotFound />;

  // Right after the workspace was created its Triage project is known to be empty, and its row may not have arrived yet.
  const firstRunEmpty = firstRun && (kind === 'empty' || kind === 'loading');

  return (
    <FiltersLayout
      panel={
        project && (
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
        title={project ? <ProjectBreadcrumb workspace={workspace} team={team} project={project} /> : prefix}
        pages={project && <ProjectTabs workspace={workspace} prefix={project.prefix} current="issues" />}
        views={project && <ProjectViews layout={layout} onLayoutChange={setLayout} />}
        actions={
          project && (
            <ProjectActions
              projectId={project.id}
              filters={filterState}
              onToggleFilters={panel.toggle}
              panelOpen={panel.open}
              display={<DisplayButton display={display} kind="project" layout={layout} onLayoutChange={setLayout} />}
            >
              <FavoriteButton kind="project" targetId={project.id} />
              <ProjectCsvMenu
                project={project}
                view={{ scope, options: display.options, filters: filterState.filters }}
                saveAs={{ target: { scope: 'project', projectId: project.id }, layout }}
              />
            </ProjectActions>
          )
        }
      />
      <ShellContent className={layout === 'board' ? 'flex flex-col' : undefined}>
        {firstRunEmpty ? (
          <FirstRunEmptyState workspace={workspace} prefix={prefix} />
        ) : (
          <ProjectBody
            state={kind}
            projectId={project?.id}
            workspace={workspace}
            onClearFilters={filterState.clear}
            filters={filterState.filters}
            filterBar={
              <FilterBar
                scope={scope}
                state={filterState}
                onOpenPanel={panel.show}
                actions={
                  project && (
                    <SaveViewButton
                      workspace={workspace}
                      target={{ scope: 'project', projectId: project.id }}
                      filters={filterState.filters}
                      layout={layout}
                      display={display.options}
                    />
                  )
                }
              />
            }
            layout={layout}
            options={display.options}
            onHiddenColumns={(keys) => display.update({ hidden_columns: keys })}
          />
        )}
      </ShellContent>
    </FiltersLayout>
  );
}
