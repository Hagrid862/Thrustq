'use client';

import type { SyncRow } from '@thrustq/shared';
import { useQuery } from '../store';
import { subscriptionKey } from '../store/indexes';

/** The person's reminder on an issue (#704), or `null` while there is none or either is not known. */
export function useReminder(
  userId: string | null | undefined,
  issueId: string | null | undefined,
): SyncRow<'issue_reminder'> | null {
  return useQuery(`reminder:${userId}:${issueId}`, (query) => {
    if (!userId || !issueId) return null;
    const id = query.lookup('reminderByUserIssue', subscriptionKey(userId, issueId));
    return (id === undefined ? undefined : query.row('issue_reminder', id)) ?? null;
  });
}
