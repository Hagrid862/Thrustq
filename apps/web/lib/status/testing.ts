/** A team's statuses for tests (#714): the six every team starts with, and "QA" after In Review. Only tests import it. */
import { DEFAULT_TEAM_STATUS_NAMES, type IssueStatus, issueStatusSchema, type SyncRow } from '@thrustq/shared';
import { id, TEAM } from '../local-db/testing';

const at = '2026-12-08T09:00:00.000Z';

export const teamStatus = (
  statusId: string,
  category: IssueStatus,
  overrides: Partial<SyncRow<'team_status'>> = {},
): SyncRow<'team_status'> => ({
  id: statusId,
  workspace_id: id('1'),
  team_id: TEAM,
  category,
  name: DEFAULT_TEAM_STATUS_NAMES[category],
  color: null,
  position: 0,
  created_at: at,
  updated_at: at,
  ...overrides,
});

/** The id of the team's first status of a category. */
export const statusIdOf = (category: IssueStatus): string => id(`5${issueStatusSchema.options.indexOf(category)}`);

export const QA = id('59');

export const teamStatuses: SyncRow<'team_status'>[] = [
  ...issueStatusSchema.options.map((category) => teamStatus(statusIdOf(category), category)),
  teamStatus(QA, 'in_review', { name: 'QA', color: 'purple', position: 1 }),
];
