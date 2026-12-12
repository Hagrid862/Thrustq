'use client';

import { IconEdit } from '@tabler/icons-react';
import { useCreateIssue } from './create-issue-provider';
import { FilterToggle } from './filter-toggle';
import { IconButton } from './icon-button';

/**
 * The toolbar of the lists that have no view switch yet (My issues, a team's list): Filter and Create issue, which opens
 * the form with `projectId` chosen when there is one. Same buttons as `ProjectActions` (layout.md, header contents).
 */
export function ListActions({ projectId }: { projectId?: string }) {
  const createIssue = useCreateIssue();
  return (
    <>
      {/* The filters panel arrives with #122; until then the toggle is drawn and can't be used. */}
      <FilterToggle disabled />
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
