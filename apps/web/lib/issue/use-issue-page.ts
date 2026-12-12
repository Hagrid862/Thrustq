'use client';

import type { SyncRow } from '@thrustq/shared';
import { useIssue, useIssueByKey } from '../store';
import { type RowPresence, usePresence } from '../sync/use-row-presence';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type IssuePageData = {
  presence: RowPresence;
  issue: SyncRow<'issue'> | undefined;
  /**
   * The address names an old ID of the issue (it was moved to another project). The page shows the issue all the
   * same; the redirect to its current ID is #114's.
   */
  moved: boolean;
};

/**
 * Finds the issue an address names, by its ID (`WEB-42`, current or old) or its UUID, in the local copy. The copy
 * holds only what the person may see, so a missing issue, an unknown ID and an issue in a private project are the same
 * answer (`missing`), once the copy has had its first pull: Not found never says which.
 */
export function useIssuePage(ref: string): IssuePageData {
  const byId = uuidPattern.test(ref);
  const direct = useIssue(byId ? ref : null);
  const byKey = useIssueByKey(byId ? '' : ref);
  const issue = direct ?? byKey?.issue;
  const presence = usePresence(issue !== undefined, ref);
  return { presence, issue, moved: byKey?.moved ?? false };
}
