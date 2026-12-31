import { SYNC_BUILD, type SyncChange } from '@thrustq/shared';

// A web build checks every row of a pull against closed lists, and one value it does not know fails the whole pull: a
// tab left open during a release, or a `web` that was rolled back, would get nothing any more. So it is answered in the
// shape of its version (sync-protocol.md, Versioning). Its copy is never the one a later build goes on with: that one
// downloads the workspace again. Entities it does not know it skips.
//
// Two earlier builds are told apart. `1` names its person but not its lists (`SYNC_BUILD_HEADER`). `0` is of the release
// before migration 0026, and names neither.

/** Which lists a client knows: see above. `SYNC_BUILD` knows them all. */
export type ClientBuild = number;

/** The notification types added since build 1. */
const SINCE_BUILD_1 = new Set(['pull_request']);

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
const NOTIFICATION_TYPES = new Set(['reacted', 'reminder', 'due_soon', 'initiative_updated', ...SINCE_BUILD_1]);

/** The longest cycle it knows, in weeks. */
const CYCLE_LENGTH_WEEKS = 4;

const olderStatus = (value: unknown): unknown => (typeof value === 'string' ? (STATUS[value] ?? value) : value);

/** `data` of a `status_changed` row: `{ from, to }`. */
const olderData = (data: Record<string, unknown>) => ({
  ...data,
  ...('from' in data && { from: olderStatus(data.from) }),
  ...('to' in data && { to: olderStatus(data.to) }),
});

/** `change` as the build of the release before migration 0026 can read it, or `null` when it has no row for it. */
function changeForBuild0(change: SyncChange): SyncChange | null {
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

/** `change` as `build` can read it, or `null` when it has no row for it. */
export function changeForBuild(change: SyncChange, build: ClientBuild): SyncChange | null {
  if (build >= SYNC_BUILD) return change;
  if (build < 1) return changeForBuild0(change);
  if (change.op !== 'upsert') return change;
  const listed = change.entity === 'notification' || change.entity === 'notification_preference';
  return listed && SINCE_BUILD_1.has(change.row.type) ? null : change;
}

/** The changes that can need it, told from their text: a first sync has too many to read each again. */
const textOf = (values: Iterable<string>) => new RegExp(`"(?:${[...values].join('|')})"`);
const MAY_DIFFER: readonly RegExp[] = [
  textOf([...Object.keys(STATUS), ...ACTIVITY_KINDS, ...NOTIFICATION_TYPES, 'admin', 'guest', 'cycle_length_weeks']),
  textOf(SINCE_BUILD_1),
];

/** The same for changes that are JSON already, as a first sync writes them. */
export function linesForBuild(changes: readonly string[], build: ClientBuild): readonly string[] {
  const mayDiffer = MAY_DIFFER[build];
  if (!mayDiffer) return changes;
  return changes.flatMap((json) => {
    if (!mayDiffer.test(json)) return [json];
    const change = changeForBuild(JSON.parse(json) as SyncChange, build);
    return change ? [JSON.stringify(change)] : [];
  });
}

export function changesForBuild(changes: readonly SyncChange[], build: ClientBuild): SyncChange[] {
  return changes.flatMap((change) => changeForBuild(change, build) ?? []);
}
