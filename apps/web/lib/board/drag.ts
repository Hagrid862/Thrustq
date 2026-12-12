/**
 * The rules of dragging a board card (#192), apart from React and the drag library. A drag changes only the card's
 * status: a column is a status, and inside it the order is always priority, then newest (F8). Nothing about where a
 * card was dropped inside a column is kept, so there is no manual ordering to store.
 */
import { type IssueStatus, issueStatusSchema, type SyncRow } from '@thrustq/shared';
import { compareIssues } from '../store';

/** What a card carries while it is dragged: the issue, the ID people read and where it is now. */
export type DragData = { issueId: string; key: string; status: IssueStatus };

/** What a column carries as a drop target: its status. */
export type DropData = { status: IssueStatus };

export function isDragData(data: unknown): data is DragData {
  if (typeof data !== 'object' || data === null) return false;
  const { issueId, key, status } = data as Partial<DragData>;
  return typeof issueId === 'string' && typeof key === 'string' && issueStatusSchema.safeParse(status).success;
}

/** The status a column stands for, from the data of whatever the card is over. */
export function dropTargetStatus(data: unknown): IssueStatus | null {
  if (typeof data !== 'object' || data === null) return null;
  const parsed = issueStatusSchema.safeParse((data as Partial<DropData>).status);
  return parsed.success ? parsed.data : null;
}

/**
 * The status to set when a card is dropped on `target`: `null` when nothing changes, i.e. it was dropped outside every
 * column or back on its own, where it lands in the same place anyway.
 */
export function statusToSet(source: DragData, target: unknown): IssueStatus | null {
  const status = dropTargetStatus(target);
  return status !== null && status !== source.status ? status : null;
}

/**
 * What a finished drag asks for: the issue and its new status, or `null` when nothing is to be saved (canceled,
 * dropped outside the columns or back on its own status).
 */
export function dropChange(end: {
  canceled: boolean;
  source: { data: unknown } | null | undefined;
  target: { data: unknown } | null | undefined;
}): { issueId: string; status: IssueStatus } | null {
  const data = end.source?.data;
  if (end.canceled || !isDragData(data)) return null;
  const status = statusToSet(data, end.target?.data);
  return status === null ? null : { issueId: data.issueId, status };
}

/**
 * Where the dragged issue would land in a column: how many of its cards sort before it (priority, then newest). The
 * insertion line sits at this index. `ids` are the column's issues in display order; `rowOf` reads an issue.
 */
export function landingIndex(
  ids: readonly string[],
  dragged: SyncRow<'issue'>,
  rowOf: (issueId: string) => SyncRow<'issue'> | undefined,
): number {
  let index = 0;
  for (const id of ids) {
    const row = rowOf(id);
    if (row && id !== dragged.id && compareIssues(row, dragged) < 0) index++;
  }
  return index;
}
