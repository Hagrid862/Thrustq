import type { SyncChange } from '@thrustq/shared';

// The web build of the release before migration 0026 checks every row of a pull against closed lists, and one value it
// does not know fails the whole pull: a tab left open during the release, or a `web` that was rolled back, would get
// nothing any more. So it is answered in the shape of its version (sync-protocol.md, Versioning). Its copy is never
// the one a later build goes on with: that one downloads the workspace again. Entities it does not know it skips.

/** The statuses added since, as the category it knows that is nearest. */
const STATUS: Record<string, string> = { triage: 'backlog', duplicate: 'canceled' };

/** Rows with one of these say nothing to it: they are left out. */
const ACTIVITY_KINDS = new Set([
  'comment_resolved',
  'comment_unresolved',
  'milestone_changed',
  'estimate_changed',
  'archived',
  'unarchived',
  'deleted',
  'restored',
]);
const NOTIFICATION_TYPES = new Set(['reacted', 'reminder', 'due_soon', 'initiative_updated']);

/** The longest cycle it knows, in weeks. */
const CYCLE_LENGTH_WEEKS = 4;

const olderStatus = (value: unknown): unknown => (typeof value === 'string' ? (STATUS[value] ?? value) : value);

/** `data` of a `status_changed` row: `{ from, to }`. */
const olderData = (data: Record<string, unknown>) => ({
  ...data,
  ...('from' in data && { from: olderStatus(data.from) }),
  ...('to' in data && { to: olderStatus(data.to) }),
});

/** `change` as the earlier build can read it, or `null` when it has no row for it. */
export function changeForEarlierBuild(change: SyncChange): SyncChange | null {
  if (change.op !== 'upsert') return change;
  switch (change.entity) {
    case 'issue':
      return { ...change, row: { ...change.row, status: olderStatus(change.row.status) as typeof change.row.status } };
    case 'activity_event':
      if (ACTIVITY_KINDS.has(change.row.kind)) return null;
      if (change.row.kind !== 'status_changed') return change;
      return { ...change, row: { ...change.row, data: olderData(change.row.data) } };
    case 'notification':
      if (NOTIFICATION_TYPES.has(change.row.type)) return null;
      if (change.row.type !== 'status_changed') return change;
      return { ...change, row: { ...change.row, data: olderData(change.row.data) } };
    case 'notification_preference':
      return NOTIFICATION_TYPES.has(change.row.type) ? null : change;
    case 'group_collapse':
      return change.row.status in STATUS ? null : change;
    case 'workspace_member':
      // What it shows only: every request is checked against the role in the database.
      return change.row.role === 'owner' ? change : { ...change, row: { ...change.row, role: 'member' } };
    case 'team':
      return change.row.cycle_length_weeks <= CYCLE_LENGTH_WEEKS
        ? change
        : { ...change, row: { ...change.row, cycle_length_weeks: CYCLE_LENGTH_WEEKS } };
    default:
      return change;
  }
}

/** The changes that can need it, told from their text: a first sync has too many to read each again. */
const MAY_DIFFER = new RegExp(
  `"(?:${[...Object.keys(STATUS), ...ACTIVITY_KINDS, ...NOTIFICATION_TYPES, 'admin', 'guest', 'cycle_length_weeks'].join('|')})"`,
);

/** The same for changes that are JSON already, as a first sync writes them. */
export function linesForEarlierBuild(changes: readonly string[]): string[] {
  return changes.flatMap((json) => {
    if (!MAY_DIFFER.test(json)) return [json];
    const change = changeForEarlierBuild(JSON.parse(json) as SyncChange);
    return change ? [JSON.stringify(change)] : [];
  });
}

export function changesForEarlierBuild(changes: readonly SyncChange[]): SyncChange[] {
  return changes.flatMap((change) => changeForEarlierBuild(change) ?? []);
}
