/**
 * The rules of dragging a board card (#192), apart from React and the drag library. A drag changes only what the board's
 * columns stand for: the status, or under another grouping (#694) the priority, the assignee, the cycle or the
 * estimate. Inside a
 * column the order is the board's ordering, so nothing about where a card was dropped there is kept.
 *
 * Boards grouped by project or by label don't drag: moving an issue to another project renumbers it, which asks first,
 * and a card under several labels has no one label to trade.
 */
import {
  type DisplayGrouping,
  isEstimateOnScale,
  issuePrioritySchema,
  issueStatusSchema,
  type SyncRow,
} from '@thrustq/shared';
import { type GroupRef, groupKey } from '../display/groups';
import type { IssueMutation } from '../issue/use-issue-mutation';
import { type Query, selectProjectViewers } from '../store';
import { compareIssues } from '../store/indexes';

export type MovableGrouping = 'status' | 'priority' | 'assignee' | 'cycle' | 'estimate';

export function canDragIn(grouping: DisplayGrouping): grouping is MovableGrouping {
  return (
    grouping === 'status' ||
    grouping === 'priority' ||
    grouping === 'assignee' ||
    grouping === 'cycle' ||
    grouping === 'estimate'
  );
}

/** What a column carries as a drop target: what it stands for and what it is called. */
export type DropData = GroupRef & { name: string };

/** What a card carries while it is dragged: the issue, the ID people read and the column it is in. */
export type DragData = DropData & { issueId: string; key: string };

/** Whether a value can be that of a column: a status and a priority are one of theirs, the others may be "none". */
function isColumn({ grouping, value, status }: Partial<GroupRef>): boolean {
  // A category, or the id of a team's status (#714).
  if (grouping === 'status') return issueStatusSchema.safeParse(value).success || (!!status && value === status.id);
  if (grouping === 'priority') return issuePrioritySchema.safeParse(value).success;
  if (grouping === 'estimate') return value === null || (typeof value === 'string' && /^\d+$/.test(value));
  return (grouping === 'assignee' || grouping === 'cycle') && (value === null || typeof value === 'string');
}

/** The column, from the data of whatever the card is over. */
export function dropTarget(data: unknown): DropData | null {
  if (typeof data !== 'object' || data === null) return null;
  const column = data as Partial<DropData>;
  return isColumn(column) && typeof column.name === 'string' ? (column as DropData) : null;
}

export function isDragData(data: unknown): data is DragData {
  if (dropTarget(data) === null) return false;
  const { issueId, key } = data as Partial<DragData>;
  return typeof issueId === 'string' && typeof key === 'string';
}

/**
 * The column a card dropped on `target` moves to: `null` when nothing changes, i.e. it was dropped outside every column
 * or back on its own, where it lands in the same place anyway.
 */
export function columnToSet(source: DragData, target: unknown): DropData | null {
  const column = dropTarget(target);
  return column !== null && column.grouping === source.grouping && column.value !== source.value ? column : null;
}

/** What a finished drag asks for: the issue and the column it moves to, or `null` when nothing is to be saved. */
export function dropChange(end: {
  canceled: boolean;
  source: { data: unknown } | null | undefined;
  target: { data: unknown } | null | undefined;
}): { issueId: string; to: GroupRef } | null {
  const data = end.source?.data;
  if (end.canceled || !isDragData(data)) return null;
  const column = columnToSet(data, end.target?.data);
  if (column === null) return null;
  const { grouping, value, status } = column;
  return { issueId: data.issueId, to: { grouping, value, ...(status && { status }) } };
}

const toEstimate = (value: string | null) => (value === null ? null : Number(value));

/** The field of an issue that a column of `grouping` stands for, with `value` in it. */
export function movePatch({ grouping, value, status }: GroupRef): Partial<SyncRow<'issue'>> {
  switch (grouping) {
    case 'status':
      return status ? { status: status.category, status_id: status.id } : { status: issueStatusSchema.parse(value) };
    case 'priority':
      return { priority: issuePrioritySchema.parse(value) };
    case 'assignee':
      return { assignee_id: value };
    case 'cycle':
      return { cycle_id: value };
    case 'estimate':
      return { estimate: toEstimate(value) };
    default:
      return {};
  }
}

/** The key of the column the issue is in, on a board that drags. */
export function columnKeyOf(issue: SyncRow<'issue'>, grouping: MovableGrouping): string {
  const field = {
    status: 'status',
    priority: 'priority',
    assignee: 'assignee_id',
    cycle: 'cycle_id',
    estimate: 'estimate',
  } as const;
  const value = issue[field[grouping]];
  return groupKey(grouping, value === null ? null : String(value));
}

/**
 * The key of the column among `columns` the issue is in. Read from the columns, because a team's own status (#714) is
 * not a field value that names one.
 */
export function columnKeyIn(
  columns: readonly { key: string; issueIds: readonly string[] }[],
  issue: SyncRow<'issue'>,
  grouping: MovableGrouping,
): string {
  return columns.find((column) => column.issueIds.includes(issue.id))?.key ?? columnKeyOf(issue, grouping);
}

/**
 * Why the issue can't move to the column, or `null` when it can. The server refuses the same: saying so before the card
 * moves is better than rolling it back.
 */
export function moveRefusal(query: Query, issueId: string, { grouping, value, status }: GroupRef): string | null {
  if (value === null) return null;
  const issue = query.row('issue', issueId);
  if (!issue) return null;
  if (grouping === 'status') {
    // Set by their own actions: a duplicate names the issue it duplicates, and triage is for new issues (#708).
    const category = status?.category ?? value;
    if (category === 'duplicate') return 'Use “Mark as duplicate of…” on the issue instead.';
    if (category === 'triage') return 'Only new issues wait in triage.';
  }
  if (grouping === 'cycle') {
    const teamId = query.row('project', issue.project_id)?.team_id;
    return query.row('cycle', value)?.team_id === teamId ? null : 'That cycle belongs to another team.';
  }
  if (grouping === 'estimate') {
    const teamId = query.row('project', issue.project_id)?.team_id;
    const scale = (teamId && query.row('team', teamId)?.estimate_scale) || 'none';
    return isEstimateOnScale(scale, Number(value)) ? null : "That estimate isn't on the team's scale.";
  }
  if (grouping === 'assignee') {
    const viewers = selectProjectViewers(query, issue.project_id);
    return viewers.some((user) => user.id === value) ? null : "That person can't see the issue's project.";
  }
  return null;
}

/** Saves a move: one mutation, optimistic and offline capable, the same the pickers send. */
export function sendMove(
  mutate: IssueMutation['mutate'],
  issueId: string,
  { grouping, value, status }: GroupRef,
): void {
  switch (grouping) {
    case 'status':
      void mutate(
        'issue.set_status',
        status
          ? { issue_id: issueId, status: status.category, status_id: status.id }
          : { issue_id: issueId, status: issueStatusSchema.parse(value) },
      );
      return;
    case 'priority':
      void mutate('issue.set_priority', { issue_id: issueId, priority: issuePrioritySchema.parse(value) });
      return;
    case 'assignee':
      void mutate('issue.set_assignee', { issue_id: issueId, assignee_id: value });
      return;
    case 'cycle':
      void mutate('issue.set_cycle', { issue_id: issueId, cycle_id: value });
      return;
    case 'estimate':
      void mutate('issue.set_estimate', { issue_id: issueId, estimate: toEstimate(value) });
  }
}

/**
 * Where the dragged issue would land in a column: how many of its cards sort before it (by default priority, then
 * newest). The insertion line sits at this index. `ids` are the column's issues in display order.
 */
export function landingIndex(
  ids: readonly string[],
  dragged: SyncRow<'issue'>,
  rowOf: (issueId: string) => SyncRow<'issue'> | undefined,
  compare: (a: SyncRow<'issue'>, b: SyncRow<'issue'>) => number = compareIssues,
): number {
  let index = 0;
  for (const id of ids) {
    const row = rowOf(id);
    if (row && id !== dragged.id && compare(row, dragged) < 0) index++;
  }
  return index;
}
