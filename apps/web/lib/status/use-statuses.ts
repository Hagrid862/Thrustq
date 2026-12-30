'use client';

import type { SyncRow } from '@thrustq/shared';
import { statusNames } from '../../components/status-icon';
import { useQuery } from '../store';
import {
  selectCommonTeamStatuses,
  selectIssueStatusRow,
  selectTeamIdOfIssue,
  selectTeamStatuses,
} from './team-statuses';

type Issue = Pick<SyncRow<'issue'>, 'project_id' | 'status' | 'status_id'>;

/** The team status an issue shows, and its name (the category's where the team's statuses aren't here). */
export function useIssueStatus(issue: Issue | undefined) {
  const row = useQuery(`issue-status:${issue?.project_id}:${issue?.status}:${issue?.status_id}`, (query) =>
    issue ? selectIssueStatusRow(query, issue) : undefined,
  );
  return { row, name: row?.name ?? (issue ? statusNames[issue.status] : '') };
}

export function useTeamStatuses(teamId: string | null | undefined): SyncRow<'team_status'>[] {
  return useQuery(`team-statuses:${teamId}`, (query) => selectTeamStatuses(query, teamId));
}

export function useCommonTeamStatuses(issues: readonly Issue[]): SyncRow<'team_status'>[] {
  return useQuery(`common-team-statuses:${issues.map((issue) => issue.project_id).join(',')}`, (query) =>
    selectCommonTeamStatuses(query, issues),
  );
}

/** The statuses of the team the issue is in. */
export function useIssueTeamStatuses(issue: Pick<Issue, 'project_id'> | undefined): SyncRow<'team_status'>[] {
  return useQuery(`issue-team-statuses:${issue?.project_id}`, (query) =>
    issue ? selectTeamStatuses(query, selectTeamIdOfIssue(query, issue)) : [],
  );
}
