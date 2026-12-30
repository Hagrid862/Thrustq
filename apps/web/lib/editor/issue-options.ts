'use client';

import { hasIssueNumber, type IssueStatus, type LabelColor } from '@thrustq/shared';
import { useCallback } from 'react';
import { statusNames } from '../../components/status-icon';
import { searchIssues } from '../issue/search';
import { selectIssueStatusRow } from '../status/team-statuses';
import { Query, useStore } from '../store';
import { useSyncIdentity } from '../sync/provider';

/** An issue the `#` picker offers. */
export type IssueOption = {
  key: string;
  title: string;
  status: IssueStatus;
  /** The team's name and color for the status (#714). */
  statusName: string;
  statusColor?: LabelColor | null;
};

/** How many the list shows at once; typing narrows it. */
const LIMIT = 8;

/**
 * The issues a `#query` finds, asked when the list is open: the search of the command menu over the person's copy, so it
 * works offline and lists only issues they can see. One the server hasn't numbered yet has no key to write. A query
 * with a space finds by title and ID only: a sentence that follows a `#` would otherwise match some description.
 */
export function useFindIssues(): (query: string) => IssueOption[] {
  const store = useStore();
  const userId = useSyncIdentity()?.userId;
  return useCallback(
    (query: string) =>
      userId
        ? searchIssues(new Query(store), userId, query, { limit: LIMIT })
            .filter((hit) => hasIssueNumber(hit.issue) && !(hit.match && query.includes(' ')))
            .map(({ issue, key }) => {
              const row = selectIssueStatusRow(new Query(store), issue);
              return {
                key,
                title: issue.title,
                status: issue.status,
                statusName: row?.name ?? statusNames[issue.status],
                statusColor: row?.color,
              };
            })
        : [],
    [store, userId],
  );
}
