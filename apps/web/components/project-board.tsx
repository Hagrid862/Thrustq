'use client';

import { useIssueGroups, useRow, WORKFLOW_STATUS_ORDER } from '../lib/store';
import { BoardColumn } from './board-column';
import { useCreateIssue } from './create-issue-provider';

type Props = {
  /** The project whose issues the board shows. */
  projectId: string;
  /** The workspace slug of the address, for the cards' links. */
  workspace: string;
};

/**
 * The project's board (F9, #111): all six statuses as columns in workflow order, Backlog to Canceled, Done and Canceled
 * open, scrolling sideways; inside a column the cards are by priority, then newest. Every column shows even when it is
 * empty ("No issues"), so a filtered board keeps its shape. An empty project never gets here: the view shows the
 * list's empty state for both layouts.
 *
 * Dragging a card (#191) and the arrow keys (#192) arrive later. Each column carries its `data-status` and each card
 * its `data-issue-id`, which is what they will need to find a drop target.
 */
export function ProjectBoard({ projectId, workspace }: Props) {
  const project = useRow('project', projectId);
  const groups = useIssueGroups({ projectId }, WORKFLOW_STATUS_ORDER);
  const createIssue = useCreateIssue();

  if (!project) return null;

  return (
    <div className="flex h-full w-max min-w-full gap-4">
      {groups.map((group) => (
        <BoardColumn
          key={group.status}
          status={group.status}
          issueIds={group.issueIds}
          prefix={project.prefix}
          workspace={workspace}
          onCreate={() => createIssue.open({ projectId, status: group.status })}
        />
      ))}
    </div>
  );
}
