/**
 * Delete, archive and duplicate (#697): what each sends, and how it reads. No UI. Delete and archive work offline like
 * any change of an issue; a duplicate is made of ordinary `issue.create`s, so it works offline too.
 */
import {
  ATTACHMENT_COPIES_MAX,
  attachmentIdsIn,
  attachmentPath,
  ISSUE_TRASH_DAYS,
  isEstimateOnScale,
  type MutationArgs,
  type SyncRow,
} from '@thrustq/shared';
import type { Query } from '../store';
import { type BulkRequest, issuesText } from './bulk';

type Issue = SyncRow<'issue'>;

export function deleteRequests(issues: readonly Issue[]): BulkRequest[] {
  return issues.map((issue) => ({
    issueId: issue.id,
    request: { name: 'issue.delete', args: { issue_id: issue.id } },
  }));
}

/** The sub-issues that a delete of these issues leaves behind: the marked ones go too. */
export function stayingSubIssues(query: Query, issues: readonly Issue[]): Issue[] {
  const marked = new Set(issues.map((issue) => issue.id));
  return issues.flatMap((issue) => duplicableSubIssues(query, issue.id)).filter((sub) => !marked.has(sub.id));
}

/** Issues that are archived already are left out. */
export function archiveRequests(issues: readonly Issue[]): BulkRequest[] {
  return issues
    .filter((issue) => !issue.archived_at)
    .map((issue) => ({ issueId: issue.id, request: { name: 'issue.archive', args: { issue_id: issue.id } } }));
}

/** The sub-issues a duplicate can take along: the ones still in the work, so not the archived ones. */
export function duplicableSubIssues(query: Query, issueId: string): Issue[] {
  const subIssues: Issue[] = [];
  for (const id of query.ids('issuesByParent', issueId)) {
    const issue = query.row('issue', id);
    if (issue && !issue.archived_at) subIssues.push(issue);
  }
  return subIssues;
}

/** The `issue.create` of a copy of `issue`: everything a person chose, nothing the server keeps about its past. */
function copyArgs(query: Query, issue: Issue, id: string, parentId: string | null): MutationArgs<'issue.create'> {
  const labelIds: string[] = [];
  for (const linkId of query.ids('labelsByIssue', issue.id)) {
    const link = query.row('issue_label', linkId);
    if (link) labelIds.push(link.label_id);
  }
  const project = query.row('project', issue.project_id);
  const team = query.row('team', project?.team_id ?? '');
  // A team that has turned cycles off takes no issue into one.
  const cycles = team?.cycles_enabled === true;
  // An estimate the team's scale no longer has stays with the original: no new issue takes one.
  const sized = issue.estimate !== null && team !== undefined && isEstimateOnScale(team.estimate_scale, issue.estimate);
  return {
    id,
    project_id: issue.project_id,
    title: issue.title,
    ...(issue.description === '' ? {} : { description: issue.description }),
    ...(issue.status === 'backlog' ? {} : { status: issue.status }),
    // The copy is in the same project, so the team's status goes with it (#714).
    ...(issue.status_id ? { status_id: issue.status_id } : {}),
    ...(issue.priority === 'none' ? {} : { priority: issue.priority }),
    ...(issue.assignee_id === null ? {} : { assignee_id: issue.assignee_id }),
    ...(labelIds.length === 0 ? {} : { label_ids: labelIds }),
    ...(issue.due_date === null ? {} : { due_date: issue.due_date }),
    ...(parentId === null ? {} : { parent_id: parentId }),
    ...(issue.cycle_id === null || !cycles ? {} : { cycle_id: issue.cycle_id }),
    ...(sized ? { estimate: issue.estimate } : {}),
  };
}

/**
 * A copy gets files of its own (#776): its description links to new ids, and the server gives each the bytes of the
 * original's. Decided here, so it works offline like the rest of the duplicate.
 */
function withOwnFiles(copy: MutationArgs<'issue.create'>, newId: () => string): MutationArgs<'issue.create'> {
  const sources = attachmentIdsIn(copy.description ?? '').slice(0, ATTACHMENT_COPIES_MAX);
  if (sources.length === 0) return copy;
  const files = sources.map((source) => ({ id: newId(), source_id: source }));
  let description = copy.description as string;
  for (const { id, source_id } of files) {
    description = description.replace(new RegExp(attachmentPath(source_id), 'gi'), attachmentPath(id));
  }
  return { ...copy, description, attachment_copies: files };
}

/**
 * The creations of a duplicate, the issue first: a sub-issue can be made only under a parent that is there. `null` when
 * the issue isn't in the copy.
 */
export function duplicateArgs(
  query: Query,
  issueId: string,
  { withSubIssues, newId }: { withSubIssues: boolean; newId: () => string },
): MutationArgs<'issue.create'>[] | null {
  const issue = query.row('issue', issueId);
  if (!issue) return null;
  const id = newId();
  return [
    copyArgs(query, issue, id, issue.parent_id),
    ...(withSubIssues ? duplicableSubIssues(query, issueId) : []).map((sub) => copyArgs(query, sub, newId(), id)),
  ].map((copy) => withOwnFiles(copy, newId));
}

/**
 * The milestones of the copies: `issue.create` names none, so each is set after its issue is made. `copies` are the
 * creations of `duplicateArgs`, the issue first and then its sub-issues in the same order.
 */
export function duplicateMilestones(
  query: Query,
  issueId: string,
  copies: readonly MutationArgs<'issue.create'>[],
): MutationArgs<'issue.set_milestone'>[] {
  const originals = [query.row('issue', issueId), ...duplicableSubIssues(query, issueId)];
  return copies.flatMap((copy, index) => {
    const milestoneId = originals[index]?.milestone_id;
    return milestoneId ? [{ issue_id: copy.id, milestone_id: milestoneId }] : [];
  });
}

/** The body of "Delete WEB-42?": what goes, what stays, and for how long it can be undone. */
export function deleteWarning(count: number, subIssues: number): string {
  const them = count === 1 ? 'It moves' : `${issuesText(count)} move`;
  const their = count === 1 ? 'its' : 'their';
  const kept =
    subIssues === 0
      ? ''
      : ` ${subIssues === 1 ? '1 sub-issue stays, as an issue of its own' : `${subIssues} sub-issues stay, as issues of their own`}.`;
  return `${them} to the trash with ${their} comments and history, and can be restored for ${ISSUE_TRASH_DAYS} days.${kept}`;
}
