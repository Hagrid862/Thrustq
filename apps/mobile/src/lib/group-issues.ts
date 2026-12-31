import type { IssueSummary } from '@thrustq/shared';
import { STATUS_NAMES, STATUS_ORDER } from './issue-meta';

export type IssueRow =
  | { type: 'header'; key: string; title: string; count: number }
  | { type: 'issue'; key: string; issue: IssueSummary };

/**
 * A flat list with a heading over the issues of each status, in `STATUS_ORDER`, keeping the order the server gave
 * inside a group. An issue that appears on two pages (it changed between them) is listed once.
 */
export function groupByStatus(issues: readonly IssueSummary[]): IssueRow[] {
  const unique = new Map<string, IssueSummary>();
  for (const issue of issues) if (!unique.has(issue.id)) unique.set(issue.id, issue);
  return STATUS_ORDER.flatMap((status): IssueRow[] => {
    const group = [...unique.values()].filter((issue) => issue.status === status);
    if (!group.length) return [];
    return [
      { type: 'header', key: `status-${status}`, title: STATUS_NAMES[status], count: group.length },
      ...group.map((issue): IssueRow => ({ type: 'issue', key: issue.id, issue })),
    ];
  });
}
