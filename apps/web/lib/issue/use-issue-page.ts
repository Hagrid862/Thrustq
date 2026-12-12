'use client';

import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import { useIssue, useIssueByKey, useRow } from '../store';
import { type RowPresence, usePresence } from '../sync/use-row-presence';
import { issueKey } from './issue-key';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type IssuePageData = {
  presence: RowPresence;
  issue: SyncRow<'issue'> | undefined;
  /** The address names an old ID of the issue (it was moved to another project). */
  moved: boolean;
  /**
   * The address the issue has now: its current ID (`WEB-42`), or `null` for an issue with no ID yet (created offline,
   * not numbered by the server) or whose project the copy doesn't hold. `useCanonicalIssueAddress` sends the person
   * there when the address they came by differs: a UUID, or an old ID.
   */
  canonicalRef: string | null;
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
  const project = useRow('project', issue?.project_id);
  const presence = usePresence(issue !== undefined, ref);
  const canonicalRef = issue && project && hasIssueNumber(issue) ? issueKey(project.prefix, issue) : null;
  return { presence, issue, moved: byKey?.moved ?? false, canonicalRef };
}
