'use client';

import { type GroupCollapse, type IssueStatus, isGroupCollapsed, issueStatusSchema } from '@thrustq/shared';
import { useCallback, useMemo } from 'react';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { useQuery } from '../store';
import type { Query } from '../store/query';
import { useSyncIdentity } from '../sync/provider';

/**
 * The groups the person closed in their issue lists, one setting for every list (#449, P6, group-collapse-state.md).
 * Read from the local copy, so it works offline and follows the person to another browser with the next pull.
 */

/** The `group_collapse` rows of the person in the workspace, as the shared `GroupCollapse` object. */
export function selectGroupCollapse(query: Query, userId: string, workspaceId: string): GroupCollapse {
  const saved: GroupCollapse = {};
  for (const row of query.rows('group_collapse')) {
    if (row.user_id === userId && row.workspace_id === workspaceId) saved[row.status] = row.collapsed;
  }
  return saved;
}

/** The statuses whose group starts closed: what the person chose, and the default (Done, Canceled) for the rest. */
export function collapsedStatuses(saved: GroupCollapse): IssueStatus[] {
  return issueStatusSchema.options.filter((status) => isGroupCollapsed(saved, status));
}

export type GroupCollapseSetting = {
  /** The groups a list with nothing remembered in this session starts with closed. */
  collapsed: ReadonlySet<IssueStatus>;
  /** Saves one group for the account (`preference.set_group_collapsed`). The change queues while offline. */
  save: (status: IssueStatus, collapsed: boolean) => void;
};

export function useGroupCollapse(): GroupCollapseSetting {
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? '';
  const workspaceId = identity?.workspaceId ?? '';
  const statuses = useQuery(`group-collapse:${userId}:${workspaceId}`, (query) =>
    collapsedStatuses(selectGroupCollapse(query, userId, workspaceId)),
  );
  const collapsed = useMemo(() => new Set(statuses), [statuses]);
  const { canEdit, mutate } = useIssueMutation();
  const save = useCallback(
    (status: IssueStatus, closed: boolean) => {
      if (!canEdit) return;
      void mutate('preference.set_group_collapsed', { status, collapsed: closed });
    },
    [canEdit, mutate],
  );
  return useMemo(() => ({ collapsed, save }), [collapsed, save]);
}
