'use client';

import type { DisplayOptions } from '@thrustq/shared';
import { useFilterClockKey } from '../filters/clock';
import { filtersKey, type IssueFilters, isFiltering } from '../filters/model';
import { canPickProject } from '../issue/create-issue';
import { useFindText } from '../list/find-in-view';
import { type IssueScope, useQuery } from '../store';
import { useSyncIdentity } from '../sync/provider';
import { type DisplayGroup, type GroupRef, selectDisplayGroups, selectGroupName } from './groups';
import type { DisplayLayout } from './options';

/** The groups of a list or the columns of a board, for these options and filters. */
export function useDisplayGroups(
  scope: IssueScope,
  options: DisplayOptions,
  layout: DisplayLayout,
  filters?: IssueFilters,
): DisplayGroup[] {
  const userId = useSyncIdentity()?.userId ?? '';
  const clock = useFilterClockKey(filters);
  // "Find in view" narrows what is on screen like a filter, without being one.
  const find = useFindText();
  const filtered = find !== '' || (filters !== undefined && isFiltering(filters));
  // Only what the groups depend on: a change of the properties or of the hidden columns leaves them as they are.
  const choice = `${options.group_by},${options.order_by},${options.reverse},${options.show_completed},${options.show_empty_groups}`;
  const key = `display:${layout}:${userId}:${JSON.stringify(scope)}:${choice}:${filters ? filtersKey(filters) : ''}:${clock}:${find}`;
  return useQuery(key, (query) =>
    selectDisplayGroups(query, { scope, options, layout, filters, userId, filtered, find }),
  );
}

/**
 * Whether a group's "+" can start an issue in it: not in the group of an archived project, which takes none, nor in a
 * Triage or Duplicate one, which no picker offers (#708).
 */
export function useCanCreateIn({ grouping, value, status }: GroupRef): boolean {
  const userId = useSyncIdentity()?.userId ?? '';
  const category = grouping === 'status' ? (status?.category ?? value) : null;
  const offered = category !== 'triage' && category !== 'duplicate';
  return useQuery(
    `group-create:${userId}:${grouping}:${value}:${offered}`,
    (query) => offered && (grouping !== 'project' || value === null || canPickProject(query, userId, value)),
  );
}

export function useGroupName({ grouping, value, status, scales }: GroupRef): string {
  return useQuery(`group-name:${grouping}:${value}:${status?.id}:${scales?.join()}`, (query) =>
    selectGroupName(query, { grouping, value, status, scales }),
  );
}
