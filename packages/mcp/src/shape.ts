import { createHash } from 'node:crypto';
import {
  type Comment,
  type CycleRef,
  cycleLabel,
  type Issue,
  type IssueSummary,
  type PersonRef,
  type ReactionSummary,
} from '@thrustq/shared';

const person = (value: PersonRef | null) => (value ? { id: value.id, name: value.name } : null);

/** A cycle as an agent reads it: the id that `update_issue` and `list_issues` take, and what a person calls it. */
export function describeCycle(cycle: CycleRef) {
  return {
    id: cycle.id,
    label: cycleLabel(cycle),
    starts_on: cycle.starts_on,
    ends_on: cycle.ends_on,
    current: cycle.current,
  };
}

/** Links and the workspace an issue is shown with. */
export type Links = { issueUrl: (key: string) => string };

/** An issue as an agent needs it in a list: what to read and where to open it. No ids that a tool does not take. */
export function summarizeIssue(issue: IssueSummary, links: Links) {
  return {
    key: issue.key,
    title: issue.title,
    status: issue.status,
    // The team's own status, for `set_issue_status`; absent from a server without team statuses.
    ...(issue.status_id !== null && { status_id: issue.status_id, status_name: issue.status_name }),
    priority: issue.priority,
    assignee: person(issue.assignee),
    labels: issue.labels.map((label) => label.name),
    project: { id: issue.project.id, prefix: issue.project.prefix, name: issue.project.name },
    parent: issue.parent?.key ?? null,
    cycle: issue.cycle ? describeCycle(issue.cycle) : null,
    due_date: issue.due_date,
    estimate: issue.estimate,
    // Only where the issue has an SLA: its deadline, and when it was done.
    ...(issue.sla_breaches_at !== null && {
      sla_breaches_at: issue.sla_breaches_at,
      sla_completed_at: issue.sla_completed_at,
    }),
    updated_at: issue.updated_at,
    url: links.issueUrl(issue.key),
  };
}

/** The most characters of one answer that go to a description, and to the comments of `get_issue` together. */
export const TEXT_MAX = 30_000;

/** At most `TEXT_MAX` characters of `text` from `offset`, never half of a character, and where the next part starts. */
export function textPart(text: string, offset: number) {
  let end = Math.min(text.length, offset + TEXT_MAX);
  if (end < text.length && /[\ud800-\udbff]/.test(text.charAt(end - 1))) end -= 1;
  return { text: text.slice(offset, end), next_offset: end < text.length ? end : null };
}

/**
 * What `get_issue` asks for with `description_offset`: it stands for this text read up to this offset. So a part is read
 * only after the one before it, of the same text. A string on purpose: `update_issue` does not take it for a version.
 */
export function partToken(description: string, offset: number): string {
  return `part-${createHash('sha256').update(`${offset}\n${description}`).digest('hex').slice(0, 16)}`;
}

/**
 * A description, or the part of it that fits. `description_version` comes with a whole description and with its last
 * part only: an agent that has read just the start of a long text has no version to overwrite it with.
 */
function describeText(issue: Issue, offset: number) {
  const part = textPart(issue.description, offset);
  const last = part.next_offset === null;
  const version = last ? { description_version: issue.description_version } : {};
  if (offset === 0 && last) return { description: part.text, ...version };
  return {
    description: part.text,
    ...version,
    description_part: {
      offset,
      next_offset: part.next_offset,
      total_length: issue.description.length,
      ...(part.next_offset === null ? {} : { next_token: partToken(issue.description, part.next_offset) }),
      note: 'Only a part of the description. Read the others with get_issue, passing next_offset as description_offset and next_token as description_token, and join all of them before you send a description to update_issue.',
    },
  };
}

/** One issue with its text. `description_version` is what an update of the description is written against. */
export function describeIssue(issue: Issue, links: Links, descriptionOffset = 0) {
  return {
    ...summarizeIssue(issue, links),
    creator: person(issue.creator),
    created_at: issue.created_at,
    ...describeText(issue, descriptionOffset),
    ...describeReactions(issue.reactions),
    sub_issues: issue.sub_issues.map((sub) => ({ key: sub.key, title: sub.title, status: sub.status })),
    // How this issue reads each relation (`blocked_by`, `duplicate_of`, …), only to issues the token's person can see.
    relations: issue.relations.map((relation) => ({
      type: relation.type,
      issue: { key: relation.issue.key, title: relation.issue.title, status: relation.issue.status },
    })),
  };
}

/** Emoji with who used them. Left out when there are none. */
function describeReactions(reactions: readonly ReactionSummary[]) {
  if (reactions.length === 0) return {};
  return { reactions: reactions.map(({ emoji, count, users }) => ({ emoji, count, by: users.map(person) })) };
}

/** `parent_id` only for a reply, `resolved` only for a resolved thread's first comment. */
export function describeComment(comment: Comment) {
  return {
    id: comment.id,
    author: person(comment.author),
    body: comment.body,
    created_at: comment.created_at,
    edited_at: comment.edited_at,
    ...(comment.parent_id && { parent_id: comment.parent_id }),
    ...(comment.resolved_at && { resolved: { at: comment.resolved_at, by: person(comment.resolved_by) } }),
    ...describeReactions(comment.reactions),
  };
}
