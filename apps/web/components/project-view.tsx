'use client';

import { type ProjectLayout, useProjectLayout } from '../lib/project/layout-preference';
import { type ProjectViewState, projectViewState } from '../lib/project/view-state';
import { useProjectByPrefix, useProjectIssueCount, useRow, useStoreStatus } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { usePhone } from '../lib/use-phone';
import { useCreateIssue } from './create-issue-provider';
import { EmptyState } from './empty-state';
import { FirstRunEmptyState } from './first-run-empty-state';
import { ProjectBoard } from './project-board';
import { ProjectActions, ProjectBreadcrumb } from './project-header';
import { ProjectIssueList } from './project-issue-list';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { SkeletonList } from './skeleton-list';

type BodyProps = {
  state: ProjectViewState['kind'];
  projectId: string | undefined;
  /** The workspace slug of the address: the rows' links. */
  workspace: string;
  /** Empties the filters; the no-results state's one action. */
  onClearFilters: () => void;
  /** The issues as the list (default) or the board. Only read when there are issues to show. */
  layout?: ProjectLayout;
};

/** The content card of a project's view: the list, or what stands in for it. `not-found` is the whole page, not here. */
export function ProjectBody({ state, projectId, workspace, onClearFilters, layout = 'list' }: BodyProps) {
  const createIssue = useCreateIssue();
  switch (state) {
    case 'list':
      if (!projectId) return null;
      return layout === 'board' ? (
        <ProjectBoard projectId={projectId} workspace={workspace} />
      ) : (
        <ProjectIssueList projectId={projectId} workspace={workspace} />
      );
    case 'empty':
      return <EmptyState kind="project" onCreateIssue={() => createIssue.open({ projectId })} />;
    case 'no-results':
      return <EmptyState kind="no-results" onClearFilters={onClearFilters} />;
    case 'offline':
      return <EmptyState kind="offline" />;
    case 'error':
      return <EmptyState kind="load-error" onReload={() => window.location.reload()} />;
    default:
      return <SkeletonList />;
  }
}

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The project prefix of the address, already checked to be one. */
  prefix: string;
  /** The page was opened right after the workspace was created (F1 step 7): its empty state hints at Create project too. */
  firstRun?: boolean;
};

/** No filter is ever set until the filters panel exists (#122), which replaces this with its own state. */
const noFilters = { active: false, clear: () => {} } as const;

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
  const [chosenLayout, setLayout] = useProjectLayout(project?.id);
  // Phones have no board (layout.md): the choice stays remembered for the larger window, the list shows meanwhile.
  const layout = usePhone() ? 'list' : chosenLayout;

  const { kind } = projectViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    projectFound: project !== undefined,
    sync,
    issueCount,
    filtersActive: noFilters.active,
  });

  if (kind === 'not-found') return <ShellNotFound />;

  // Right after the workspace was created its Triage project is known to be empty, and its row may not have arrived yet.
  const firstRunEmpty = firstRun && (kind === 'empty' || kind === 'loading');

  return (
    <>
      <ShellHeader
        title={project ? <ProjectBreadcrumb workspace={workspace} team={team} project={project} /> : prefix}
        actions={project && <ProjectActions projectId={project.id} layout={layout} onLayoutChange={setLayout} />}
      />
      <ShellContent>
        {firstRunEmpty ? (
          <FirstRunEmptyState workspace={workspace} prefix={prefix} />
        ) : (
          <ProjectBody
            state={kind}
            projectId={project?.id}
            workspace={workspace}
            onClearFilters={noFilters.clear}
            layout={layout}
          />
        )}
      </ShellContent>
    </>
  );
}
