// A team's own workflow statuses (#714, docs/product/statuses.md). Every status has one of the fixed categories
// of `issueStatusSchema`: `issue.status` stays the category, so filters, automations, tokens and older clients keep
// working, and `issue.status_id` names the status of the team inside it.
import { z } from 'zod';
import { type IssueStatus, issueStatusSchema } from './issue-status.js';
import { lengthBetween } from './text.js';

export const TEAM_STATUS_NAME_MAX = 40;
/** Per team, all categories together, without the one `triage` and the one `duplicate` status every team has. */
export const TEAM_STATUSES_MAX = 30;

export const teamStatusNameSchema = lengthBetween(z.string().trim(), 1, TEAM_STATUS_NAME_MAX);

/**
 * What every team starts with, one status per category, in workflow order. The database writes them for a new team
 * (the `team_default_statuses` trigger), so this and the migration say the same.
 */
export const DEFAULT_TEAM_STATUS_NAMES: Record<IssueStatus, string> = {
  triage: 'Triage',
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
  duplicate: 'Duplicate',
};

const categoryOrder = issueStatusSchema.options;

type Ordered = { id: string; category: IssueStatus; position: number };

/** Workflow order: by category, then the team's order inside it. The id settles a tie. */
export function compareTeamStatuses(a: Ordered, b: Ordered): number {
  return (
    categoryOrder.indexOf(a.category) - categoryOrder.indexOf(b.category) ||
    a.position - b.position ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * The status an issue shows: the one `status_id` names while it is of the issue's category, else the first of that
 * category (the default the server would pick). `undefined` when the statuses aren't there, e.g. a team the person
 * no longer sees.
 */
export function statusOfIssue<T extends Ordered>(
  statuses: readonly T[],
  issue: { status: IssueStatus; status_id?: string | null },
): T | undefined {
  const inCategory = statuses.filter((status) => status.category === issue.status).sort(compareTeamStatuses);
  return inCategory.find((status) => status.id === issue.status_id) ?? inCategory[0];
}
