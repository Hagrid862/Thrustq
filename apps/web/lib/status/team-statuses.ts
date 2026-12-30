/**
 * A team's statuses as the screens read them (#714, docs/product/statuses.md). `issue.status` is the category and
 * `issue.status_id` the team's status inside it. Where the local copy has no statuses of a team, the six categories
 * stand in, under their usual names.
 */
import { type IssueStatus, type LabelColor, type SyncRow, statusOfIssue, workflowStatusSchema } from '@thrustq/shared';
import { statusNames } from '../../components/status-icon';
import type { Query } from '../store/query';

/** A status a screen can show or offer. `id` is left out for a bare category. */
export type StatusChoice = { category: IssueStatus; id?: string; name: string; color?: LabelColor | null };

type Issue = Pick<SyncRow<'issue'>, 'project_id' | 'status' | 'status_id'>;

/** The team's statuses in workflow order. */
export function selectTeamStatuses(query: Query, teamId: string | null | undefined): SyncRow<'team_status'>[] {
  if (!teamId) return [];
  return query.ids('statusesByTeam', teamId).flatMap((id) => query.row('team_status', id) ?? []);
}

export function selectTeamIdOfIssue(query: Query, issue: Pick<Issue, 'project_id'>): string | null {
  return query.row('project', issue.project_id)?.team_id ?? null;
}

/** The team status an issue shows, or `undefined` when its team's statuses aren't on this device. */
export function selectIssueStatusRow(query: Query, issue: Issue): SyncRow<'team_status'> | undefined {
  return statusOfIssue(selectTeamStatuses(query, selectTeamIdOfIssue(query, issue)), issue);
}

/** The statuses of the one team all the issues are in; none when they are in several, so categories are offered. */
export function selectCommonTeamStatuses(
  query: Query,
  issues: readonly Pick<Issue, 'project_id'>[],
): SyncRow<'team_status'>[] {
  const teams = new Set(issues.map((issue) => selectTeamIdOfIssue(query, issue)));
  return teams.size === 1 ? selectTeamStatuses(query, [...teams][0]) : [];
}

/** What the status of an issue is called. */
export function selectStatusName(query: Query, issue: Issue): string {
  return selectIssueStatusRow(query, issue)?.name ?? statusNames[issue.status];
}

export function toChoice(row: SyncRow<'team_status'>): StatusChoice {
  return { category: row.category, id: row.id, name: row.name, color: row.color };
}

export const categoryChoices: readonly StatusChoice[] = workflowStatusSchema.options.map((category) => ({
  category,
  name: statusNames[category],
}));

const isWorkflow = (status: SyncRow<'team_status'>) => workflowStatusSchema.safeParse(status.category).success;

/**
 * What a picker offers for a team: its statuses, or the six categories. Never Triage or Duplicate, which are not picked:
 * an issue gets there by being created by an outsider, or by being marked a duplicate of another (#708).
 */
export function statusChoices(rows: readonly SyncRow<'team_status'>[]): readonly StatusChoice[] {
  return rows.length > 0 ? rows.filter(isWorkflow).map(toChoice) : categoryChoices;
}

/** The value of a choice in a picker. */
export const choiceValue = (choice: StatusChoice): string => choice.id ?? choice.category;

/** The arguments of `issue.set_status` and `issue.create` that name a choice. */
export function statusArgs({ category, id }: StatusChoice): { status: IssueStatus; status_id?: string } {
  return id === undefined ? { status: category } : { status: category, status_id: id };
}

/** Whether an issue already is in the chosen status. `current` is the row it shows. */
export function isCurrentStatus(
  choice: StatusChoice,
  issue: Pick<Issue, 'status'>,
  current: Pick<SyncRow<'team_status'>, 'id'> | undefined,
): boolean {
  return issue.status === choice.category && (choice.id === undefined || current?.id === choice.id);
}
