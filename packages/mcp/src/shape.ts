import type { Comment, Issue, IssueSummary, PersonRef } from '@thrustq/shared';

const person = (value: PersonRef | null) => (value ? { id: value.id, name: value.name } : null);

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
    due_date: issue.due_date,
    updated_at: issue.updated_at,
    url: links.issueUrl(issue.key),
  };
}

/** One issue with its text. `description_version` is what an update of the description is written against. */
export function describeIssue(issue: Issue, links: Links) {
  return {
    ...summarizeIssue(issue, links),
    creator: person(issue.creator),
    created_at: issue.created_at,
    description: issue.description,
    description_version: issue.description_version,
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
