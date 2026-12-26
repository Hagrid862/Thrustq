'use client';

import { IconEdit, IconLayoutKanban, IconList, IconLock } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type ReactNode, useEffect, useMemo } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { cx } from '../lib/cx';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import type { ProjectLayout } from '../lib/project/layout-preference';
import { projectProgressLabel, projectProgressText } from '../lib/project/progress';
import { routes } from '../lib/routes';
import { useProjectProgress } from '../lib/store';
import { isNoBoard, useNoBoard, usePhone } from '../lib/use-phone';
import { useRegisterCommands } from './command-menu-provider';
import { useCreateIssue } from './create-issue-provider';
import { FilterToggle } from './filter-toggle';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { keepLoadingIssueBoard } from './lazy-issue-board';
import { ProgressRing } from './progress-ring';
import { SegmentedControl, type SegmentedOption } from './segmented-control';
import { linkTrack, tabLink } from './tabs';

export const layoutOptions: readonly SegmentedOption<ProjectLayout>[] = [
  { value: 'list', label: 'List', icon: IconList },
  { value: 'board', label: 'Board', icon: IconLayoutKanban },
];

type BreadcrumbProps = {
  workspace: string;
  team: Pick<SyncRow<'team'>, 'id' | 'name'> | undefined;
  project: Pick<SyncRow<'project'>, 'id' | 'name' | 'access'>;
};

/**
 * "Team / Project" with a lock after a private project and then the project's progress (layout.md, header contents).
 * It is the page's `h1`: the team links to its list, the project is the page itself. The lock is decorative; the
 * sidebar reads "private" the same way.
 *
 * One flex row inside the `h1`, so on a narrow header the names shorten (each with an ellipsis, the team's first: the
 * project is the page) and the lock and the progress keep their place: the `h1`'s own `truncate` would cut the end of the line, which is the progress.
 * Below `xl` the progress is for screen readers only, so the names have the header's room.
 *
 * Below `md` the team's link is positioned, so what follows it can't cover part of its touch target when the header has
 * squeezed it to its narrowest (WCAG 2.5.8).
 */
export function ProjectBreadcrumb({ workspace, team, project }: BreadcrumbProps) {
  return (
    <span className="flex min-w-0 items-baseline">
      {team && (
        <>
          <Link
            href={routes.team(workspace, team.id)}
            className="-mx-4 -my-2 min-w-40 shrink-9999 truncate rounded-4 px-4 py-2 text-text-tertiary -outline-offset-2 hover:text-text-secondary max-md:relative max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12"
          >
            {team.name}
          </Link>
          <span aria-hidden className="shrink-0 px-6 text-text-tertiary">
            /
          </span>
        </>
      )}
      <span className="min-w-0 truncate">{project.name}</span>
      {project.access === 'private' && (
        <>
          <Icon as={IconLock} className="ml-6 shrink-0 self-center text-text-tertiary" />
          <span className="sr-only">, private</span>
        </>
      )}
      <ProjectProgress projectId={project.id} />
    </span>
  );
}

/**
 * "3/7" after the project's name: issues done out of all of them but the Canceled ones (F20, #205). It reads the local
 * copy, so it changes the moment an issue is finished, optimistically, and again if the server rejects the change.
 * Nothing shows for a project with no issues to do: there is nothing to count yet. Screen readers get the sentence.
 */
function ProjectProgress({ projectId }: { projectId: string }) {
  const progress = useProjectProgress(projectId);
  if (progress.total === 0) return null;
  return (
    <>
      <span
        aria-hidden
        title={projectProgressLabel(progress)}
        className="ml-8 inline-flex shrink-0 items-center gap-4 self-center text-small text-text-tertiary tabular-nums max-xl:hidden"
      >
        <ProgressRing done={progress.done} total={progress.total} />
        {projectProgressText(progress)}
      </span>
      <span className="sr-only">, {projectProgressLabel(progress)}</span>
    </>
  );
}

/** Phone web, drawn before any script runs: the same rule as `useNoBoard` (a touch screen below `md`). */
const NO_BOARD_VARIANT = '[@media(max-width:767px)_and_(pointer:coarse)]:hidden';

/**
 * The List | Board switch of a project's header (layout.md, "Header contents"), drawn right after the breadcrumb. Hidden on
 * phones: the `mobile/header` there holds Filter and create only (components.md, Mobile navigation), and phone web has no
 * board. A narrow window with a mouse, which is what a laptop at 200% or 400% zoom is (WCAG 1.4.4, 1.4.10), keeps the
 * switch, icons only below `md` so it fits the 48 px header, with the 44 px hit area every control gets there; below
 * 480 px it is "Layout" in the Display panel, so the title keeps its room. `⌘K` offers
 * the other layout as "Switch to board" or "Switch to list" (F9 step 4), so the switch needs no mouse; phone web has
 * no board, so it offers nothing there.
 */
export function ProjectViews({
  layout = 'list',
  onLayoutChange = () => {},
}: {
  /** The layout shown, which the switch marks. */
  layout?: ProjectLayout;
  onLayoutChange?: (layout: ProjectLayout) => void;
}) {
  const narrow = usePhone();
  const noBoard = useNoBoard();
  // The board's code is fetched as soon as there is a way to it, so it opens at once, also offline (#609). Phone web has
  // no board, so it fetches none; asked here too, because `noBoard` is still `false` in the pass that hydrates. A failure
  // is left alone: the board itself says it couldn't load, when it is asked for.
  useEffect(() => {
    if (noBoard || isNoBoard()) return;
    return keepLoadingIssueBoard();
  }, [noBoard]);
  const source = useMemo<CommandSource | null>(() => {
    if (noBoard) return null;
    const next: ProjectLayout = layout === 'board' ? 'list' : 'board';
    return {
      id: 'project-layout',
      commands: [
        {
          id: 'project-layout:switch',
          title: next === 'board' ? 'Switch to board' : 'Switch to list',
          group: 'actions',
          icon: next === 'board' ? IconLayoutKanban : IconList,
          // Not found by the word "list" or "board" alone: they are in issue titles, and Enter on those must open the issue.
          titleStartOnly: true,
          run: (menu) => {
            menu.close();
            onLayoutChange(next);
          },
        },
      ],
    };
  }, [noBoard, layout, onLayoutChange]);
  useRegisterCommands(source);
  if (noBoard) return null;
  return (
    <SegmentedControl
      label="View"
      options={layoutOptions}
      value={layout}
      onValueChange={onLayoutChange}
      iconOnly={narrow}
      // Below 480 px it would leave the page's title no room: the Display panel has it there (#694).
      className={cx(NO_BOARD_VARIANT, 'max-[480px]:hidden')}
    />
  );
}

/**
 * "Issues | Overview" after a project's name (#696): two pages of the project, so links, the current one marked.
 */
export function ProjectTabs({
  workspace,
  prefix,
  current,
}: {
  workspace: string;
  prefix: string;
  current: 'issues' | 'overview';
}) {
  const tabs = [
    { id: 'issues', label: 'Issues', href: routes.project(workspace, prefix) },
    { id: 'overview', label: 'Overview', href: routes.projectOverview(workspace, prefix) },
  ] as const;
  return (
    <nav aria-label="Project pages" className={linkTrack}>
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === current ? 'page' : undefined}
          className={tabLink(tab.id === current)}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The view header's toolbar (layout.md, "Header contents"): Filter and Create issue, which opens the create issue form
 * with this project chosen.
 */
export function ProjectActions({
  projectId,
  filters,
  onToggleFilters,
  panelOpen = false,
  display,
  children,
  filterable = true,
}: {
  projectId?: string;
  /** The page's filters: their count shows on the toggle, and the toggle looks selected while any is set. */
  filters?: Pick<IssueFiltersState, 'count'> & Partial<Pick<IssueFiltersState, 'active'>>;
  /** Opens and closes the filters panel (#199). Without it the toggle is drawn and can't be used. */
  onToggleFilters?: () => void;
  /** The filters panel is open: the toggle is pressed. */
  panelOpen?: boolean;
  /** The display options button (#694), after Filter. */
  display?: ReactNode;
  /** More buttons after Create issue: a saved view's menu (F19). */
  children?: ReactNode;
  /** The page has issues to filter. Without, only Create issue shows: the project's overview. */
  filterable?: boolean;
}) {
  const createIssue = useCreateIssue();
  return (
    <>
      {filterable && (
        <FilterToggle
          disabled={!onToggleFilters}
          onClick={onToggleFilters}
          count={filters?.count}
          pressed={panelOpen}
          active={filters?.active === true}
        />
      )}
      {display}
      <IconButton
        icon={IconEdit}
        label="Create issue"
        shortcut="create-issue"
        aria-haspopup="dialog"
        className="max-md:size-44"
        onClick={() => createIssue.open({ projectId })}
      />
      {children}
    </>
  );
}
