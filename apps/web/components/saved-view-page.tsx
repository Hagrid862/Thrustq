'use client';

import { type SavedViewLayout, type SyncRow, sameDisplayOptions } from '@thrustq/shared';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useExportCsv } from '../lib/csv/use-export-csv';
import { scopeKindOf } from '../lib/display/options';
import { useDisplayOptions } from '../lib/display/use-display-options';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { resetViewAddress, useIssueFilters } from '../lib/filters/use-issue-filters';
import { restoreLostFocus } from '../lib/focus';
import { type ProjectViewState, projectViewState } from '../lib/project/view-state';
import { routes } from '../lib/routes';
import { useViewLayout } from '../lib/saved-views/layout-param';
import { filterFieldsOf, fromStoredFilters, isChanged, shareableTeamId, targetOf } from '../lib/saved-views/model';
import { useSavedViewActions } from '../lib/saved-views/use-saved-view-actions';
import {
  type IssueScope,
  useRow,
  useScopeIssueCount,
  useScopeMatchCount,
  useStoreStatus,
  useTeamOfPerson,
} from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useDocumentTitle } from '../lib/use-document-title';
import { useNoBoard } from '../lib/use-phone';
import { Appear } from './appear';
import { Button } from './button';
import { DisplayButton } from './display-menu';
import { EmptyState } from './empty-state';
import { FavoriteButton } from './favorite-button';
import { FilterBar } from './filter-bar';
import { FiltersLayout, FiltersPanel, focusFiltersToggle } from './filters-panel';
import { IssueList } from './issue-list';
import { LazyIssueBoard } from './lazy-issue-board';
import { ListActions } from './list-actions';
import { ListStateBody } from './list-state-body';
import { ProjectBoard } from './project-board';
import { ProjectActions, ProjectViews } from './project-header';
import { SavedViewMenu } from './saved-view-menu';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The view's id from the address, already checked to be one. */
  viewId: string;
};

/**
 * A saved view (F19, #129): the list or board of its scope with the filters it stores. It reads the person's own copy,
 * so it opens offline. A view that isn't in the copy is Not found like one that doesn't exist (D3), once the copy has had
 * its first pull; somebody else's personal view is never in the copy at all. A view somebody shared with a team of the
 * person (P5, #444) is: the person sees it, with the issues they can see, and only its creator changes it.
 */
export function SavedViewPage({ workspace, viewId }: Props) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const row = useRow('saved_view', viewId);
  // The person's own, or one shared with a team (the server sends no other; this is the second guard).
  const view = row && (row.user_id === identity?.userId || row.shared_with_team_id !== null) ? row : undefined;

  const { kind } = projectViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    projectFound: view !== undefined,
    sync,
    issueCount: 0,
  });

  if (view && identity) return <SavedViewBody workspace={workspace} view={view} userId={identity.userId} />;
  if (kind === 'not-found') return <ShellNotFound />;
  return (
    <FiltersLayout panel={null}>
      <ShellHeader />
      <ShellContent>
        <ListStateBody state={kind === 'empty' ? 'loading' : kind} list={null} empty={null} onClearFilters={() => {}} />
      </ShellContent>
    </FiltersLayout>
  );
}

/** Where the person goes when the view is deleted: the page it was a view of, My issues when that is gone. */
function useParentPath(workspace: string, view: SyncRow<'saved_view'>, userId: string): string {
  const project = useRow('project', view.project_id);
  const team = useTeamOfPerson(view.team_id ?? '', userId);
  if (view.scope === 'project' && project) return routes.project(workspace, project.prefix);
  if (view.scope === 'team' && team) return routes.team(workspace, team.id);
  return routes.myIssues(workspace);
}

function SavedViewBody({
  workspace,
  view,
  userId,
}: {
  workspace: string;
  view: SyncRow<'saved_view'>;
  userId: string;
}) {
  const router = useRouter();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const identity = useSyncIdentity();
  const actions = useSavedViewActions();
  const exportCsv = useExportCsv();
  const panel = useFiltersPanel();
  const noBoard = useNoBoard();
  const [leaving, setLeaving] = useState(false);
  // The tab says which view this is, not only that it is one.
  useDocumentTitle(`${view.name} · Thrustq`);

  const fields = filterFieldsOf(view.scope);
  const defaults = useMemo(() => fromStoredFilters(view.filters, fields), [view.filters, fields]);
  const filterState = useIssueFilters(fields, { defaults });
  const [selected, setLayout] = useViewLayout(view.layout);
  // Phone web has no board (layout.md). What is saved is what is on screen.
  const boardable = !noBoard;
  const layout: SavedViewLayout = boardable ? selected : 'list';
  // What is compared with the view and sent with Update view: where the board can't be shown (a phone)
  // the stored layout stands, so showing the list there is neither a change nor an overwrite of the board.
  const savedLayout: SavedViewLayout = boardable ? selected : view.layout;

  const target = targetOf(view);
  const project = useRow('project', view.project_id);
  const team = useTeamOfPerson(view.team_id ?? '', userId);
  const parent = useParentPath(workspace, view, userId);
  // Sharing (P5, #444): only the creator shares, edits and deletes. The team a view can be shared with is the one it is
  // of, or its project's.
  const creator = view.user_id === userId;
  const shareableId = shareableTeamId(view, project?.team_id ?? null);
  const shareableTeam = useRow('team', shareableId ?? '');
  const sharedWithTeam = useRow('team', view.shared_with_team_id ?? '');

  // The scope of what the view lists. A lost project or team has no issues in the copy, so it lists none (F19).
  const scope = useMemo<IssueScope>(() => {
    if (view.scope === 'project') return { projectId: view.project_id ?? '' };
    if (view.scope === 'team') return { teamId: view.team_id ?? '', viewerId: userId };
    return { assigneeId: userId };
  }, [view.scope, view.project_id, view.team_id, userId]);
  const issueCount = useScopeIssueCount(scope);
  // The view's own display options are what the page starts with; a change stays here until "Update view" (#694).
  const display = useDisplayOptions(`view:${view.id}`, view.display);
  const matchingCount = useScopeMatchCount(scope, filterState.filters);

  const state: ProjectViewState['kind'] = leaving
    ? 'loading'
    : projectViewState({
        identified: identity !== null,
        storeReady: storeStatus === 'ready',
        projectFound: true,
        sync,
        issueCount,
        filtersActive: filterState.active,
        matchingCount,
      }).kind;

  if (!target) return <ShellNotFound />;

  const changedList = isChanged(view, filterState.filters, savedLayout);
  const changedDisplay = !sameDisplayOptions(view.display, display.options);
  const changed = changedList || changedDisplay;
  const update = async () => {
    if (changedList && !(await actions.update(view.id, { filters: filterState.filters, layout: savedLayout }))) return;
    if (changedDisplay && !(await actions.setDisplay(view.id, display.options))) return;
    resetViewAddress();
    display.reset();
    // The view is saved, so the button goes: focus moves to the header's Filter button, not to `body` (WCAG 2.4.3).
    restoreLostFocus(focusFiltersToggle);
  };
  const remove = async () => {
    // Leave first: the row is gone from the copy as soon as the mutation is made, and its page would say Not found.
    setLeaving(true);
    router.replace(parent);
    if (!(await actions.remove(view.id))) setLeaving(false);
  };

  const setSharing = async (teamId: string | null) => {
    await actions.setSharing(view.id, teamId);
  };
  const menu = (
    <SavedViewMenu
      workspace={workspace}
      view={view}
      target={target}
      filters={filterState.filters}
      layout={savedLayout}
      display={display.options}
      sharing={{
        creator,
        sharedWith: sharedWithTeam ? { id: sharedWithTeam.id, name: sharedWithTeam.name } : null,
        shareable: shareableTeam ? { id: shareableTeam.id, name: shareableTeam.name } : null,
        onSetSharing: setSharing,
      }}
      onDelete={remove}
      onExport={() =>
        void exportCsv({ name: view.name, scope, options: display.options, filters: filterState.filters })
      }
    />
  );
  const displayButton = (
    <DisplayButton display={display} kind={scopeKindOf(scope)} layout={layout} onLayoutChange={setLayout} />
  );
  const toolbar =
    view.scope === 'project' ? (
      <ProjectActions
        projectId={project?.id}
        filters={filterState}
        onToggleFilters={panel.toggle}
        panelOpen={panel.open}
        display={displayButton}
      >
        <FavoriteButton kind="view" targetId={view.id} />
        {menu}
      </ProjectActions>
    ) : (
      <ListActions
        projectId={team?.default_project_id}
        filters={filterState}
        onToggleFilters={panel.toggle}
        panelOpen={panel.open}
        display={displayButton}
      >
        <FavoriteButton kind="view" targetId={view.id} />
        {menu}
      </ListActions>
    );

  const hideColumns = (keys: string[]) => display.update({ hidden_columns: keys });
  const list =
    layout !== 'board' ? (
      <IssueList
        scope={scope}
        workspace={workspace}
        filters={filterState.filters}
        options={display.options}
        create={view.scope === 'my_issues' ? { assigneeId: userId } : undefined}
      />
    ) : view.scope === 'project' ? (
      <ProjectBoard
        projectId={view.project_id ?? ''}
        workspace={workspace}
        filters={filterState.filters}
        options={display.options}
        onHiddenColumns={hideColumns}
      />
    ) : (
      <LazyIssueBoard
        scope={scope}
        workspace={workspace}
        filters={filterState.filters}
        create={view.scope === 'team' ? { projectId: team?.default_project_id } : { assigneeId: userId }}
        options={display.options}
        onHiddenColumns={hideColumns}
      />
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
      {/* The header shows only the view's name (prototypes.md, "Filters and saved views"). */}
      <ShellHeader
        title={view.name}
        views={<ProjectViews layout={layout} onLayoutChange={setLayout} />}
        actions={toolbar}
      />
      <ShellContent className={layout === 'board' ? 'flex flex-col' : undefined}>
        <ListStateBody
          // A board that nothing matches keeps its columns, each saying "No issues" (F9).
          state={state === 'no-results' && layout === 'board' ? 'list' : state}
          list={list}
          empty={<EmptyState kind="view-empty" />}
          onClearFilters={filterState.clear}
          filterBar={
            <FilterBar
              scope={scope}
              state={filterState}
              onOpenPanel={panel.show}
              keepWithoutChips={changed && creator}
              actions={
                creator ? (
                  <Appear>
                    {changed && (
                      <span className="motion-item [--collapse-gap:--spacing(1.5)]">
                        <span className="flex">
                          <Button
                            variant="text"
                            size="small"
                            aria-disabled={actions.canEdit ? undefined : true}
                            onClick={() => void update()}
                          >
                            Update view
                          </Button>
                        </span>
                      </span>
                    )}
                  </Appear>
                ) : undefined
              }
            />
          }
        />
      </ShellContent>
    </FiltersLayout>
  );
}
