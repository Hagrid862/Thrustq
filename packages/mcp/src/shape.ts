import {
  type Comment,
  type CycleRef,
  cycleLabel,
  type Issue,
  type IssueSummary,
  type PersonRef,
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
    priority: issue.priority,
    assignee: person(issue.assignee),
    labels: issue.labels.map((label) => label.name),
    project: { id: issue.project.id, prefix: issue.project.prefix, name: issue.project.name },
    parent: issue.parent?.key ?? null,
    cycle: issue.cycle ? describeCycle(issue.cycle) : null,
    due_date: issue.due_date,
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
 * A description, or the part of it that fits. `description_version` comes with a whole description and with its last
 * part only: an agent that has read just the start of a long text has no version to overwrite it with. Every part says
 * which version it is of (`of_version`), and `get_issue` reads a later one only for that same version, so parts of two
 * texts are never joined.
 */
function describeText(issue: Issue, offset: number) {
  const part = textPart(issue.description, offset);
  const version = part.next_offset === null ? { description_version: issue.description_version } : {};
  if (offset === 0 && part.next_offset === null) return { description: part.text, ...version };
  return {
    description: part.text,
    ...version,
    description_part: {
      offset,
      next_offset: part.next_offset,
      total_length: issue.description.length,
      of_version: issue.description_version,
      note: 'Only a part of the description. Read the others with get_issue, passing next_offset as description_offset and of_version as description_version, and join all of them before you send a description to update_issue.',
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
    sub_issues: issue.sub_issues.map((sub) => ({ key: sub.key, title: sub.title, status: sub.status })),
    // How this issue reads each relation (`blocked_by`, `duplicate_of`, …), only to issues the token's person can see.
    relations: issue.relations.map((relation) => ({
      type: relation.type,
      issue: { key: relation.issue.key, title: relation.issue.title, status: relation.issue.status },
    })),
  };
}

export function describeComment(comment: Comment) {
  return {
    id: comment.id,
    author: person(comment.author),
    body: comment.body,
    created_at: comment.created_at,
    edited_at: comment.edited_at,
  };
}
