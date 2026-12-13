'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { useHasNewAssignment, useNewAssignmentCount } from '../store';
import { useSyncIdentity } from '../sync/provider';

/**
 * F16, step 2: opening an issue clears its "new" marker. Called by the issue page: while the person has an unseen
 * marker on the issue and the copy can be changed, it queues `assignment.mark_seen` (offline too: the optimistic
 * change clears the dot and the count at once, the push follows). Once per page, so a refusal that rolls the change
 * back can't make the page ask again in a loop; the next opening asks again.
 */
export function useMarkSeenOnOpen(issueId: string): void {
  const userId = useSyncIdentity()?.userId ?? '';
  const isNew = useHasNewAssignment(issueId, userId);
  const { canEdit, mutate } = useIssueMutation();
  const sent = useRef(false);
  useEffect(() => {
    if (!isNew || !canEdit || sent.current) return;
    sent.current = true;
    void mutate('assignment.mark_seen', { issue_id: issueId });
  }, [isNew, canEdit, mutate, issueId]);
}

/** What the "Mark all as seen" button and command of My issues need (F16, step 3). */
export type MarkAllSeen = {
  /** Whether the button and the command exist: something is unseen and the copy can be changed. */
  visible: boolean;
  /** Queues `assignment.mark_all_seen`; the dots and the count clear at once. */
  run: () => Promise<void>;
  /** What the polite live region says after it ran ("Marked all as seen"), else empty. */
  announcement: string;
};

/** "Mark all as seen" (F16, step 3, components.md "My issues"): the button of the header and the `⌘K` command share it. */
export function useMarkAllSeen(): MarkAllSeen {
  const userId = useSyncIdentity()?.userId ?? '';
  const unseen = useNewAssignmentCount(userId);
  const { canEdit, mutate } = useIssueMutation();
  const [announcement, setAnnouncement] = useState('');
  const run = useCallback(async () => {
    if (!canEdit) return;
    const handle = await mutate('assignment.mark_all_seen', {});
    if (handle) setAnnouncement('Marked all as seen');
  }, [canEdit, mutate]);
  // The sentence is for one announcement: cleared, so the next run is read again.
  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => setAnnouncement(''), 3000);
    return () => clearTimeout(timer);
  }, [announcement]);
  return { visible: canEdit && unseen > 0, run, announcement };
}
