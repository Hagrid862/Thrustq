'use client';

import { useCallback, useMemo } from 'react';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { useQuery } from '../store';
import { useSyncIdentity } from '../sync/provider';
import { selectSubscribed } from './subscription';

/** Whether the person is subscribed to the issue, or `null` while the person or the issue is not known. */
export function useIsSubscribed(userId: string | null | undefined, issueId: string | null | undefined): boolean | null {
  return useQuery(`subscribed:${userId}:${issueId}`, (query) =>
    userId && issueId ? selectSubscribed(query, userId, issueId) : null,
  );
}

export type IssueSubscription = {
  /** `null` until the person and the issue are known: the control is not drawn then. */
  subscribed: boolean | null;
  /** Whether the copy can be changed now (confirmed, sync not stopped). Offline counts: the mutation queues. */
  canEdit: boolean;
  /** Subscribes or unsubscribes, whichever the current state is not, and says so. */
  toggle: () => void;
};

/** What `issue.subscribe` and `issue.unsubscribe` are told to a screen reader. */
export function subscriptionText(subscribed: boolean, issueKey: string): string {
  return subscribed ? `Subscribed to ${issueKey}` : `Unsubscribed from ${issueKey}`;
}

/**
 * The person's subscription to one issue, for the issue header and `⌘K`. Both mutations work offline and are
 * idempotent (the same one again is a no-op), so a double press can't leave the wrong state.
 */
export function useIssueSubscription(issueId: string | null | undefined, issueKey: string): IssueSubscription {
  const userId = useSyncIdentity()?.userId;
  const subscribed = useIsSubscribed(userId, issueId);
  const { canEdit, mutate } = useIssueMutation();
  const toggle = useCallback(() => {
    if (!canEdit || !issueId || subscribed === null) return;
    const next = !subscribed;
    void mutate(
      next ? 'issue.subscribe' : 'issue.unsubscribe',
      { issue_id: issueId },
      subscriptionText(next, issueKey),
    );
  }, [canEdit, issueId, subscribed, mutate, issueKey]);
  return useMemo(() => ({ subscribed, canEdit, toggle }), [subscribed, canEdit, toggle]);
}
