'use client';

import { IconEdit } from '@tabler/icons-react';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import { useCreateIssue } from './create-issue-provider';
import { FilterToggle } from './filter-toggle';
import { IconButton } from './icon-button';

/**
 * The toolbar of the lists that have no view switch yet (My issues, a team's list): Filter and Create issue, which opens
 * the form with `projectId` chosen when there is one. Same buttons as `ProjectActions` (layout.md, header contents).
 */
export function ListActions({
  projectId,
  filters,
  onToggleFilters,
}: {
  projectId?: string;
  /** The page's filters: their count shows on the toggle (#198); whether the panel is open (`active`) is #199's. */
  filters?: Pick<IssueFiltersState, 'count'>;
  /** Opens and closes the filters panel (#199). Until the panel exists the toggle is drawn and can't be used. */
  onToggleFilters?: () => void;
}) {
  const createIssue = useCreateIssue();
  return (
    <>
      <FilterToggle disabled={!onToggleFilters} onClick={onToggleFilters} count={filters?.count} />
      <IconButton
        icon={IconEdit}
        label="Create issue"
        shortcut="create-issue"
        aria-haspopup="dialog"
        className="max-md:size-44"
        onClick={() => createIssue.open({ projectId })}
      />
    </>
  );
}
