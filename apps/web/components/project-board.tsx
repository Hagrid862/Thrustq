'use client';

import { DragDropProvider, DragOverlay } from '@dnd-kit/react';
import { dropChange, isDragData } from '../lib/board/drag';
import type { IssueFilters } from '../lib/filters/model';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useIssueGroups, useRow, WORKFLOW_STATUS_ORDER } from '../lib/store';
import { BoardCard } from './board-card';
import { BoardColumn } from './board-column';
import { dragPlugins, dragSensors } from './board-drag';
import { useCreateIssue } from './create-issue-provider';

type Props = {
  /** The project whose issues the board shows. */
  projectId: string;
  /** The workspace slug of the address, for the cards' links. */
  workspace: string;
  /** The filters (#198): the cards that match. Every column stays, empty or not. */
  filters?: IssueFilters;
};

/**
 * The project's board (F9, #111): all six statuses as columns in workflow order, Backlog to Canceled, Done and Canceled
 * open, scrolling sideways; inside a column the cards are by priority, then newest. Every column shows even when it is
 * empty ("No issues"), so a filtered board keeps its shape. An empty project never gets here: the view shows the
 * list's empty state for both layouts.
 *
 * Dragging a card (#192) changes only its status, like the status picker: `issue.set_status`, optimistic and offline
 * capable, and a column is a status, not an order. A dropped card lands where the column's sort puts it (priority,
 * then newest), so nothing about its position is stored. A refusal rolls the move back, which puts the card in its old
 * column again, and the engine's rollback toast names the issue. The keyboard on the board is #191.
 *
 * The board is the rest of a flex column (the content card), under the filter bar, so its columns keep the height
 * that is left.
 */
export function ProjectBoard({ projectId, workspace, filters }: Props) {
  const project = useRow('project', projectId);
  const groups = useIssueGroups({ projectId }, WORKFLOW_STATUS_ORDER, filters);
  const createIssue = useCreateIssue();
  const { canEdit, mutate } = useIssueMutation();

  if (!project) return null;

  return (
    <DragDropProvider
      sensors={dragSensors}
      plugins={dragPlugins}
      onDragEnd={({ canceled, operation: { source, target } }) => {
        const change = dropChange({ canceled, source, target });
        if (change) void mutate('issue.set_status', { issue_id: change.issueId, status: change.status });
      }}
    >
      <div className="flex min-h-0 w-max min-w-full flex-1 gap-4">
        {groups.map((group) => (
          <BoardColumn
            key={group.status}
            status={group.status}
            issueIds={group.issueIds}
            prefix={project.prefix}
            workspace={workspace}
            canDrag={canEdit}
            onCreate={() => createIssue.open({ projectId, status: group.status })}
          />
        ))}
      </div>
      {/* The lifted card follows the pointer. It is a picture of the card: the real one stays behind as the ghost. */}
      <DragOverlay dropAnimation={null}>
        {(source) =>
          isDragData(source.data) ? (
            <div aria-hidden inert>
              <BoardCard issueId={source.data.issueId} prefix={project.prefix} workspace={workspace} drag="dragging" />
            </div>
          ) : null
        }
      </DragOverlay>
    </DragDropProvider>
  );
}
