import type { CreateIssueBody, Issue, IssuePriority, UpdateIssueBody } from '@thrustq/shared';
import { statusBody } from '../../lib/issue-meta';
import { UNASSIGNED } from './choices';

/** What the form holds. `status` is a team status id or a category, `assignee` a user id or `UNASSIGNED`. */
export interface Draft {
  title: string;
  description: string;
  project: string | null;
  status: string;
  priority: IssuePriority;
  assignee: string;
  dueDate: string | null;
}

export const emptyDraft = (project: string | null): Draft => ({
  title: '',
  description: '',
  project,
  status: 'todo',
  priority: 'none',
  assignee: UNASSIGNED,
  dueDate: null,
});

export const draftOf = (issue: Issue): Draft => ({
  title: issue.title,
  description: issue.description,
  project: issue.project.id,
  status: issue.status_id ?? issue.status,
  priority: issue.priority,
  assignee: issue.assignee?.id ?? UNASSIGNED,
  dueDate: issue.due_date,
});

export function createBody(draft: Draft, project: string): CreateIssueBody {
  return {
    title: draft.title.trim(),
    project_id: project,
    ...(draft.description.trim() ? { description: draft.description } : {}),
    ...statusBody(draft.status),
    priority: draft.priority,
    ...(draft.assignee === UNASSIGNED ? {} : { assignee_id: draft.assignee }),
    ...(draft.dueDate ? { due_date: draft.dueDate } : {}),
  };
}

/**
 * Only what the person changed, so an edit never writes back a value someone else changed meanwhile. `version` is the
 * description's version as the form opened: the server refuses a description written over a newer one. Null when
 * nothing changed.
 */
export function updateBody(before: Draft, after: Draft, version: number): UpdateIssueBody | null {
  const body: UpdateIssueBody = {
    ...(after.title.trim() === before.title ? {} : { title: after.title.trim() }),
    ...(after.description === before.description
      ? {}
      : { description: after.description, description_version: version }),
    ...(after.status === before.status ? {} : statusBody(after.status)),
    ...(after.priority === before.priority ? {} : { priority: after.priority }),
    ...(after.assignee === before.assignee
      ? {}
      : { assignee_id: after.assignee === UNASSIGNED ? null : after.assignee }),
    ...(after.dueDate === before.dueDate ? {} : { due_date: after.dueDate }),
  };
  return Object.keys(body).length ? body : null;
}
