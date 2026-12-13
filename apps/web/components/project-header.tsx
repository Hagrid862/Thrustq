'use client';

import { IconEdit, IconLayoutKanban, IconList, IconLock } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import type { ProjectLayout } from '../lib/project/layout-preference';
import { routes } from '../lib/routes';
import { useCreateIssue } from './create-issue-provider';
import { FilterToggle } from './filter-toggle';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { SegmentedControl, type SegmentedOption } from './segmented-control';

const views: readonly SegmentedOption<ProjectLayout>[] = [
  { value: 'list', label: 'List', icon: IconList },
  { value: 'board', label: 'Board', icon: IconLayoutKanban },
];

type BreadcrumbProps = {
  workspace: string;
  team: Pick<SyncRow<'team'>, 'id' | 'name'> | undefined;
  project: Pick<SyncRow<'project'>, 'name' | 'access'>;
};

/**
 * "Team / Project" with a lock after a private project (layout.md, header contents). It is the page's `h1`: the team
 * links to its list, the project is the page itself. The lock is decorative; the sidebar reads "private" the same way.
 */
export function ProjectBreadcrumb({ workspace, team, project }: BreadcrumbProps) {
  return (
    <>
      {team && (
        <>
          <Link
            href={routes.team(workspace, team.id)}
            className="rounded-4 text-text-tertiary outline-offset-2 hover:text-text-secondary"
          >
            {team.name}
          </Link>
          <span aria-hidden className="px-6 text-text-tertiary">
            /
          </span>
        </>
      )}
      <span>{project.name}</span>
      {project.access === 'private' && (
        <>
          <Icon as={IconLock} className="ml-6 inline align-text-bottom text-text-tertiary" />
          <span className="sr-only">, private</span>
        </>
      )}
    </>
  );
}

/**
 * The view header's toolbar (layout.md, "Header contents"): the List | Board switch, Filter and Create issue, which opens
 * the create issue form with this project chosen. The switch is hidden on phones: the `mobile/header` there holds Filter
 * and create only (components.md, Mobile navigation).
 */
export function ProjectActions({
  projectId,
  layout = 'list',
  onLayoutChange = () => {},
  filters,
  onToggleFilters,
  panelOpen = false,
  children,
}: {
  projectId?: string;
  /** The layout shown, which the switch marks. */
  layout?: ProjectLayout;
  onLayoutChange?: (layout: ProjectLayout) => void;
  /** The page's filters: their count shows on the toggle, and the toggle looks selected while any is set. */
  filters?: Pick<IssueFiltersState, 'count'> & Partial<Pick<IssueFiltersState, 'active'>>;
  /** Opens and closes the filters panel (#199). Without it the toggle is drawn and can't be used. */
  onToggleFilters?: () => void;
  /** The filters panel is open: the toggle is pressed. */
  panelOpen?: boolean;
  /** More buttons after Create issue: a saved view's menu (F19). */
  children?: ReactNode;
}) {
  const createIssue = useCreateIssue();
  return (
    <>
      <SegmentedControl
        label="View"
        options={views}
        value={layout}
        onValueChange={onLayoutChange}
        className="max-md:hidden"
      />
      <FilterToggle
        disabled={!onToggleFilters}
        onClick={onToggleFilters}
        count={filters?.count}
        pressed={panelOpen}
        active={panelOpen || filters?.active === true}
      />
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
