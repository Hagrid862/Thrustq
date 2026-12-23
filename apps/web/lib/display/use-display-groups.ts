'use client';

import type { DisplayOptions } from '@thrustq/shared';
import { useFilterClockKey } from '../filters/clock';
import { filtersKey, type IssueFilters, isFiltering } from '../filters/model';
import { canPickProject } from '../issue/create-issue';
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
  const filtered = filters !== undefined && isFiltering(filters);
  // Only what the groups depend on: a change of the properties or of the hidden columns leaves them as they are.
  const choice = `${options.group_by},${options.order_by},${options.reverse},${options.show_completed},${options.show_empty_groups}`;
  const key = `display:${layout}:${userId}:${JSON.stringify(scope)}:${choice}:${filters ? filtersKey(filters) : ''}:${clock}`;
  return useQuery(key, (query) => selectDisplayGroups(query, { scope, options, layout, filters, userId, filtered }));
}

/** Whether a group's "+" can start an issue in it: not in the group of an archived project, which takes none. */
export function useCanCreateIn({ grouping, value }: GroupRef): boolean {
  const userId = useSyncIdentity()?.userId ?? '';
  return useQuery(
    `group-create:${userId}:${grouping}:${value}`,
    (query) => grouping !== 'project' || value === null || canPickProject(query, userId, value),
  );
}

export function useGroupName({ grouping, value }: GroupRef): string {
  return useQuery(`group-name:${grouping}:${value}`, (query) => selectGroupName(query, { grouping, value }));
}
