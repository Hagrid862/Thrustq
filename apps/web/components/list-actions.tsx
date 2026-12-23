'use client';

import { IconEdit } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import { useCreateIssue } from './create-issue-provider';
import { FilterToggle } from './filter-toggle';
import { IconButton } from './icon-button';

/**
 * The toolbar of My issues, a team's page and a cycle's: Filter, Display and Create issue, which opens
 * the form with `projectId` chosen when there is one. Same buttons as `ProjectActions` (layout.md, header contents).
 */
export function ListActions({
  projectId,
  cycleId,
  filters,
  onToggleFilters,
  panelOpen = false,
  leading,
  display,
  children,
}: {
  projectId?: string;
  /** A cycle's page: the new issue starts in this cycle (#427). */
  cycleId?: string;
  /** The page's filters: their count shows on the toggle, and the toggle looks selected while any is set. */
  filters?: Pick<IssueFiltersState, 'count'> & Partial<Pick<IssueFiltersState, 'active'>>;
  /** Opens and closes the filters panel (#199). Without it the toggle is drawn and can't be used. */
  onToggleFilters?: () => void;
  /** The filters panel is open: the toggle is pressed. */
  panelOpen?: boolean;
  /** The display options button (#694), after Filter. */
  display?: ReactNode;
  /** Before Filter: the "Mark all as seen" button of My issues. */
  leading?: ReactNode;
  /** More buttons after Create issue: a saved view's menu (F19). */
  children?: ReactNode;
}) {
  const createIssue = useCreateIssue();
  return (
    <>
      {leading}
      <FilterToggle
        disabled={!onToggleFilters}
        onClick={onToggleFilters}
        count={filters?.count}
        pressed={panelOpen}
        active={panelOpen || filters?.active === true}
      />
      {display}
      <IconButton
        icon={IconEdit}
        label="Create issue"
        shortcut="create-issue"
        aria-haspopup="dialog"
        className="max-md:size-44"
        onClick={() => createIssue.open({ projectId, cycleId })}
      />
      {children}
    </>
  );
}
