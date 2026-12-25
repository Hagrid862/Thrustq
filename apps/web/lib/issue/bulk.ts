/**
 * Bulk edit (#453, P16): what a change to several selected issues sends, and how a partial refusal is told. No UI, no
 * store: the callers hand over the issues' rows. Each change is the normal mutation of one issue (`issue.set_status`,
 * ...), so offline and permissions work as for one issue; issues that already have the value are left out, as the
 * pickers do for one.
 */
import type { IssuePriority, IssueStatus, SyncRow } from '@thrustq/shared';
import type { MutationOutcome, MutationRequest } from '../sync';
import { reasonClause } from '../sync/rollbacks';

/** One mutation of a bulk change, with the issue it is about. */
export type BulkRequest = { issueId: string; request: MutationRequest };

type Issue = SyncRow<'issue'>;

/** `statusId` names one status of the team inside the category (#714). */
export function statusRequests(issues: readonly Issue[], status: IssueStatus, statusId?: string): BulkRequest[] {
  return issues
    .filter((issue) => issue.status !== status || (statusId !== undefined && issue.status_id !== statusId))
    .map((issue) => ({
      issueId: issue.id,
      request: {
        name: 'issue.set_status',
        args: { issue_id: issue.id, status, ...(statusId === undefined ? {} : { status_id: statusId }) },
      },
    }));
}

export function priorityRequests(issues: readonly Issue[], priority: IssuePriority): BulkRequest[] {
  return issues
    .filter((issue) => issue.priority !== priority)
    .map((issue) => ({
      issueId: issue.id,
      request: { name: 'issue.set_priority', args: { issue_id: issue.id, priority } },
    }));
}

/** `assigneeId` `null` unassigns. */
export function assigneeRequests(issues: readonly Issue[], assigneeId: string | null): BulkRequest[] {
  return issues
    .filter((issue) => issue.assignee_id !== assigneeId)
    .map((issue) => ({
      issueId: issue.id,
      request: { name: 'issue.set_assignee', args: { issue_id: issue.id, assignee_id: assigneeId } },
    }));
}

/** `null` takes the date off. */
export function dueDateRequests(issues: readonly Issue[], dueDate: string | null): BulkRequest[] {
  return issues
    .filter((issue) => issue.due_date !== dueDate)
    .map((issue) => ({
      issueId: issue.id,
      request: { name: 'issue.set_due_date', args: { issue_id: issue.id, due_date: dueDate } },
    }));
}

/** `null` takes the estimate off. */
export function estimateRequests(issues: readonly Issue[], estimate: number | null): BulkRequest[] {
  return issues
    .filter((issue) => issue.estimate !== estimate)
    .map((issue) => ({
      issueId: issue.id,
      request: { name: 'issue.set_estimate', args: { issue_id: issue.id, estimate } },
    }));
}

/** `null` takes the issues out of their cycle. */
export function cycleRequests(issues: readonly Issue[], cycleId: string | null): BulkRequest[] {
  return issues
    .filter((issue) => issue.cycle_id !== cycleId)
    .map((issue) => ({
      issueId: issue.id,
      request: { name: 'issue.set_cycle', args: { issue_id: issue.id, cycle_id: cycleId } },
    }));
}

/** `null` takes the issues out of their milestone. Offered only while every issue is in one project. */
export function milestoneRequests(issues: readonly Issue[], milestoneId: string | null): BulkRequest[] {
  return issues
    .filter((issue) => issue.milestone_id !== milestoneId)
    .map((issue) => ({
      issueId: issue.id,
      request: { name: 'issue.set_milestone', args: { issue_id: issue.id, milestone_id: milestoneId } },
    }));
}

/**
 * Giving several issues one parent, or none (`null`). One level only: an issue with sub-issues of its own can't go
 * under another, and the parent can't go under itself, so those are left out.
 */
export function parentRequests(
  issues: readonly Issue[],
  parentId: string | null,
  hasSubIssues: (issueId: string) => boolean,
): BulkRequest[] {
  return issues
    .filter((issue) => issue.parent_id !== parentId)
    .filter((issue) => parentId === null || (issue.id !== parentId && !hasSubIssues(issue.id)))
    .map((issue) => ({
      issueId: issue.id,
      request: { name: 'issue.set_parent', args: { issue_id: issue.id, parent_id: parentId } },
    }));
}

/** Follows or unfollows the issues that don't already stand that way. */
export function subscribeRequests(
  issues: readonly Issue[],
  subscribed: boolean,
  isSubscribed: (issueId: string) => boolean,
): BulkRequest[] {
  return issues
    .filter((issue) => isSubscribed(issue.id) !== subscribed)
    .map((issue) => ({
      issueId: issue.id,
      request: { name: subscribed ? 'issue.subscribe' : 'issue.unsubscribe', args: { issue_id: issue.id } },
    }));
}

/**
 * Picking a label for several issues: it goes on every issue that doesn't have it, and when they all have it, it comes
 * off every one. A label is never half toggled, so the same pick twice undoes itself, as for one issue (P16 says nothing
 * about a mixed selection: this is the rule built, an open point of the pull request).
 */
export function labelRequests(
  issues: readonly Issue[],
  labelId: string,
  labelsOf: (issueId: string) => ReadonlySet<string>,
): BulkRequest[] {
  const lacking = issues.filter((issue) => !labelsOf(issue.id).has(labelId));
  const add = lacking.length > 0;
  return (add ? lacking : issues).map((issue) => ({
    issueId: issue.id,
    request: {
      name: add ? 'issue.add_label' : 'issue.remove_label',
      args: { issue_id: issue.id, label_id: labelId },
    },
  }));
}

/** Whether the label is on every one of the issues: how the labels picker checks it, and what a pick does next. */
export function labelOnAll(
  issues: readonly Issue[],
  labelId: string,
  labelsOf: (issueId: string) => ReadonlySet<string>,
): boolean {
  return issues.length > 0 && issues.every((issue) => labelsOf(issue.id).has(labelId));
}

/** The value all the issues share, or `undefined` when they differ (or there are none). */
export function commonValue<T>(issues: readonly Issue[], read: (issue: Issue) => T): T | undefined {
  const [first, ...rest] = issues;
  if (!first) return undefined;
  const value = read(first);
  return rest.every((issue) => read(issue) === value) ? value : undefined;
}

/** `3 issues`, `1 issue`. */
export const issuesText = (count: number) => `${count} ${count === 1 ? 'issue' : 'issues'}`;

/** A refused issue of a bulk change: the ID people read and why, if there is something to say. */
export type Refused = { key: string; clause: string | null };

/** How many refused issues a notice lists by ID before it says "and 3 more". */
export const NOTICE_LISTED = 5;

/**
 * The one notice of a bulk change, or `null` when nothing was refused. The words of a single refusal, one issue's, are
 * the notice of a normal change ("Couldn’t save WEB-42: you can’t change this."); several name each issue with its
 * reason: "Couldn’t save 3 of 50 issues: WEB-3 (you can’t change this), WEB-9 (…), WEB-12."
 */
export function bulkNotice(total: number, refused: readonly Refused[]): string | null {
  const [only, ...others] = refused;
  if (!only) return null;
  if (others.length === 0 && total === 1) return `Couldn’t save ${only.key}${only.clause ? `: ${only.clause}` : ''}.`;
  const listed = refused
    .slice(0, NOTICE_LISTED)
    .map(({ key, clause }) => (clause ? `${key} (${clause})` : key))
    .join(', ');
  const more = refused.length - NOTICE_LISTED;
  return `Couldn’t save ${refused.length} of ${issuesText(total)}: ${listed}${more > 0 ? ` and ${more} more` : ''}.`;
}

/**
 * The refused issues of the finished mutations of a bulk change, one entry per issue (its first refusal's reason), in
 * the order the issues were given. `applied` and `elsewhere` (another tab pushed it; that tab says if it was refused)
 * aren't refusals.
 */
export function refusedIssues(
  outcomes: readonly { issueId: string; key: string; outcome: MutationOutcome }[],
): Refused[] {
  const refused = new Map<string, Refused>();
  for (const { issueId, key, outcome } of outcomes) {
    if (refused.has(issueId) || outcome.status === 'applied' || outcome.status === 'elsewhere') continue;
    const clause = outcome.status === 'rejected' ? reasonClause({ kind: 'rejected', code: outcome.code }) : null;
    refused.set(issueId, { key, clause });
  }
  return [...refused.values()];
}

/** What a screen reader hears once a bulk change is queued: the words of the one-issue change and how many issues. */
export const bulkAnnouncement = (change: string, count: number) => `${change}: ${issuesText(count)}`;
