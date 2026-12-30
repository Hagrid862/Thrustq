import type { IssuePriority, IssueStatus, IssueSummary, TeamStatusRef } from '@thrustq/shared';

/** In the order lists show them: what is being worked on first, what is over last. */
export const STATUS_ORDER: readonly IssueStatus[] = [
  'in_progress',
  'in_review',
  'todo',
  'triage',
  'backlog',
  'done',
  'canceled',
  'duplicate',
];

/** In workflow order, as pickers list them. */
export const WORKFLOW_ORDER: readonly IssueStatus[] = [
  'triage',
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'canceled',
  'duplicate',
];

export const STATUS_NAMES: Record<IssueStatus, string> = {
  triage: 'Triage',
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
  duplicate: 'Duplicate',
};

export const PRIORITY_ORDER: readonly IssuePriority[] = ['urgent', 'high', 'medium', 'low', 'none'];

export const PRIORITY_NAMES: Record<IssuePriority, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority',
};

export const OPEN_STATUSES = 'triage,backlog,todo,in_progress,in_review';
export const CLOSED_STATUSES = 'done,canceled,duplicate';

/** The name a team gave the status, or the default one. */
export const statusNameOf = (issue: Pick<IssueSummary, 'status' | 'status_name'>): string =>
  issue.status_name ?? STATUS_NAMES[issue.status];

export interface StatusChoice {
  /** A team status id, or a status when the team has none of its own. */
  value: string;
  label: string;
  status: IssueStatus;
}

/**
 * What an issue of `teamId` can be set to: the team's own statuses in workflow order, or the categories when the
 * instance lists none. `triage` and `duplicate` are not set by hand.
 */
export function statusChoices(teamId: string, teamStatuses: readonly TeamStatusRef[]): StatusChoice[] {
  const settable = WORKFLOW_ORDER.filter((status) => status !== 'triage' && status !== 'duplicate');
  const own = teamStatuses.filter((status) => status.team_id === teamId);
  return settable.flatMap((category) => {
    const named = own.filter((status) => status.category === category);
    return named.length
      ? named.map((status) => ({ value: status.id, label: status.name, status: category }))
      : [{ value: category, label: STATUS_NAMES[category], status: category }];
  });
}

/** The part of a `PATCH` or `POST` body that sets the chosen status. */
export function statusBody(choice: string): { status: IssueStatus } | { status_id: string } {
  return choice in STATUS_NAMES ? { status: choice as IssueStatus } : { status_id: choice };
}
