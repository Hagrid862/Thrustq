import { type ActivityEventKind, cycleRolloverText, type SyncRow } from '@thrustq/shared';
import { priorityNames } from '../../components/priority-icon';
import { statusNames } from '../../components/status-icon';

/** Names the sentence reads from the local copy. `null` is "not in the copy": a person or issue the viewer can't see. */
export type ActivityNames = {
  /** The display name of a person. */
  person(userId: string): string | null;
  label(labelId: string): string | null;
  /** The ID people read (`WEB-3`) of an issue. */
  issueKey(issueId: string): string | null;
  /** What people read for a cycle (`Cycle 5`, or its name). `null` for a cycle the viewer's copy doesn't hold. */
  cycle(cycleId: string): string | null;
  /** A milestone's name. `null` for one the viewer's copy doesn't hold, such as a deleted one. */
  milestone(milestoneId: string): string | null;
  /** An estimate as the issue's team reads it ("M", "3 points"). */
  estimate(value: number): string;
};

/**
 * One end of a move, as the viewer may read it. `null` when the viewer has no `activity_event_ref` for that side, which
 * is how a project they can't see reaches them (decision 30): the sentence then says "another project".
 */
export type MoveEnd = { readonly project: string; readonly key: string };

/** The other issue of a relation entry, as the viewer may read it: its key, or `null` when they hold no reference. */
export type RelationEnd = MoveEnd;

const SOMEONE = 'someone';

const quoted = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? `“${value.trim()}”` : null;

function codeName<T extends string>(names: Record<T, string>, value: unknown): string | null {
  return typeof value === 'string' && value in names ? names[value as T] : null;
}

const asId = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const asName = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** `YYYY-MM-DD` as "Dec 12" (and "Dec 12, 2025" in another year), read as that calendar day wherever the browser is. */
export function dueDateLabel(value: unknown, now: Date = new Date()): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return null;
  const options: Intl.DateTimeFormatOptions =
    date.getFullYear() === now.getFullYear()
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' };
  return new Intl.DateTimeFormat('en-US', options).format(date);
}

function change(noun: string, from: string | null, to: string | null): string {
  if (to === null) return `changed ${noun}`;
  return from ? `changed ${noun} from ${from} to ${to}` : `changed ${noun} to ${to}`;
}

function assignee(event: Pick<SyncRow<'activity_event'>, 'actor_id' | 'data'>, names: ActivityNames): string {
  const { from, to, reason } = event.data;
  const fromId = asId(from);
  const toId = asId(to);
  const name = (userId: string | null) => (userId ? (names.person(userId) ?? SOMEONE) : SOMEONE);
  if (toId === null) {
    if (reason === 'lost_access') return `unassigned ${name(fromId)} (lost access)`;
    return fromId ? `unassigned ${name(fromId)}` : 'removed the assignee';
  }
  if (fromId === null) return toId === event.actor_id ? 'assigned the issue to themselves' : `assigned ${name(toId)}`;
  return `reassigned the issue from ${name(fromId)} to ${name(toId)}`;
}

function parent(data: SyncRow<'activity_event'>['data'], names: ActivityNames): string {
  const from = asId(data.from);
  const to = asId(data.to);
  const fromKey = from ? names.issueKey(from) : null;
  const toKey = to ? names.issueKey(to) : null;
  if (to === null) return fromKey ? `removed the parent issue ${fromKey}` : 'removed the parent issue';
  if (from === null) return toKey ? `made the issue a sub-issue of ${toKey}` : 'made the issue a sub-issue';
  return fromKey && toKey ? `changed the parent issue from ${fromKey} to ${toKey}` : 'changed the parent issue';
}

function cycleChange(data: SyncRow<'activity_event'>['data'], names: ActivityNames): string {
  // A move to another team's project clears the cycle with an entry that names none (`reason: 'moved'`).
  if (data.reason === 'moved') return 'removed the issue from its cycle (moved to another team)';
  const from = asId(data.from);
  const to = asId(data.to);
  const fromName = from ? names.cycle(from) : null;
  const toName = to ? names.cycle(to) : null;
  if (to === null) return fromName ? `removed the issue from ${fromName}` : 'removed the issue from its cycle';
  if (from === null) return toName ? `added the issue to ${toName}` : 'added the issue to a cycle';
  return fromName && toName ? `moved the issue from ${fromName} to ${toName}` : 'changed the cycle';
}

function milestoneChange(data: SyncRow<'activity_event'>['data'], names: ActivityNames): string {
  // A move to another project and a deleted milestone clear it, and the entry says which.
  if (data.reason === 'moved') return 'removed the issue from its milestone (moved to another project)';
  if (data.reason === 'deleted') return 'removed the issue from its milestone (milestone deleted)';
  const from = asId(data.from);
  const to = asId(data.to);
  const fromName = from ? names.milestone(from) : null;
  const toName = to ? names.milestone(to) : null;
  if (to === null)
    return fromName ? `removed the issue from milestone ${fromName}` : 'removed the issue from its milestone';
  if (from === null) return toName ? `added the issue to milestone ${toName}` : 'added the issue to a milestone';
  return fromName && toName ? `moved the issue from milestone ${fromName} to ${toName}` : 'changed the milestone';
}

function estimateChange(data: SyncRow<'activity_event'>['data'], names: ActivityNames): string {
  const from = typeof data.from === 'number' ? names.estimate(data.from) : null;
  const to = typeof data.to === 'number' ? names.estimate(data.to) : null;
  if (data.to === null) return 'removed the estimate';
  if (to === null) return 'changed the estimate';
  return from ? `changed the estimate from ${from} to ${to}` : `set the estimate to ${to}`;
}

/**
 * The rollover of a cycle (P3): the job moved the issue on when its cycle ended. The entry names the owner who last changed
 * the team's cycle settings only because every entry has a person; the line leaves them out (`IssueActivity`), so this is
 * the whole sentence, in the same register as the others. `to` is the cycle it moved to.
 */
function cycleRollover(data: SyncRow<'activity_event'>['data'], names: ActivityNames): string {
  const to = asId(data.to);
  const toName = to ? names.cycle(to) : null;
  return cycleRolloverText(toName);
}

/**
 * A relation entry (P15). `type` is how this issue reads the relation. The other issue is named only when the viewer holds
 * the reference for it, which the pull sends to people who can see both issues' projects.
 */
function relation(added: boolean, type: unknown, other: RelationEnd | null): string {
  const key = other?.key ?? 'another issue';
  if (added) {
    switch (type) {
      case 'blocks':
        return `marked the issue as blocking ${key}`;
      case 'blocked_by':
        return `marked the issue as blocked by ${key}`;
      case 'related':
        return `related the issue to ${key}`;
      case 'duplicate_of':
        return `marked the issue as a duplicate of ${key}`;
      case 'duplicated_by':
        return `marked ${key} as a duplicate of the issue`;
      default:
        return 'added a relation';
    }
  }
  switch (type) {
    case 'blocks':
      return `removed the relation “blocks ${key}”`;
    case 'blocked_by':
      return `removed the relation “blocked by ${key}”`;
    case 'related':
      return `removed the relation “related to ${key}”`;
    case 'duplicate_of':
      return `removed the relation “duplicate of ${key}”`;
    case 'duplicated_by':
      return `removed the relation “duplicated by ${key}”`;
    default:
      return 'removed a relation';
  }
}

function moved(ends: { from: MoveEnd | null; to: MoveEnd | null }): string {
  const { from, to } = ends;
  const place = (end: MoveEnd | null) => (end ? `${end.project} (${end.key})` : 'another project');
  // No ref on either side is the data model's "Moved from another project".
  if (!from && !to) return 'moved the issue from another project';
  return `moved the issue from ${place(from)} to ${place(to)}`;
}

/**
 * The sentence of an Activity entry, in the past tense, without the person (glossary: "Ana changed status to Done").
 * `cycle_rollover` is the exception that is not about a person: the line shows it with no name ("Moved to Cycle 5 (rollover)").
 * Every kind has one (`mutationActivityKinds` is tested against it). A value missing from `data`, or one the viewer can't
 * resolve, still reads: "changed the title", "added a label", "unassigned someone".
 */
export function activityText(
  event: Pick<SyncRow<'activity_event'>, 'kind' | 'actor_id' | 'data'>,
  names: ActivityNames,
  ends: { from: MoveEnd | null; to: MoveEnd | null; other?: RelationEnd | null } = { from: null, to: null },
  now: Date = new Date(),
): string {
  const { data } = event;
  const kind: ActivityEventKind = event.kind;
  switch (kind) {
    case 'issue_created':
      return 'created the issue';
    case 'title_changed': {
      const to = quoted(data.to);
      const from = quoted(data.from);
      if (!to) return 'changed the title';
      return from ? `changed the title from ${from} to ${to}` : `changed the title to ${to}`;
    }
    case 'description_changed':
      return 'edited the description';
    case 'status_changed':
      // The auto-close of a team (#697): a job, like the rollover, so the sentence stands without a name.
      if (data.reason === 'auto') return 'canceled automatically (no activity)';
      // The team's names (#714), which entries written before don't have.
      return change(
        'status',
        asName(data.from_name) ?? codeName(statusNames, data.from),
        asName(data.to_name) ?? codeName(statusNames, data.to),
      );
    case 'priority_changed':
      return change('priority', codeName(priorityNames, data.from), codeName(priorityNames, data.to));
    case 'assignee_changed':
      return assignee(event, names);
    case 'label_added':
    case 'label_removed': {
      const name = asId(data.label_id) ? names.label(asId(data.label_id) as string) : null;
      const verb = kind === 'label_added' ? 'added' : 'removed';
      return name ? `${verb} the label ${name}` : `${verb} a label`;
    }
    case 'due_date_changed': {
      const from = dueDateLabel(data.from, now);
      const to = dueDateLabel(data.to, now);
      if (!to) return 'removed the due date';
      return from ? `changed the due date from ${from} to ${to}` : `set the due date to ${to}`;
    }
    case 'estimate_changed':
      return estimateChange(data, names);
    case 'parent_changed':
      return parent(data, names);
    case 'cycle_changed':
      return cycleChange(data, names);
    case 'cycle_rollover':
      return cycleRollover(data, names);
    case 'milestone_changed':
      return milestoneChange(data, names);
    case 'moved':
      return moved(ends);
    case 'relation_added':
    case 'relation_removed':
      return relation(kind === 'relation_added', data.type, ends.other ?? null);
    case 'comment_created':
      return 'commented';
    case 'comment_edited':
      return 'edited a comment';
    case 'comment_deleted':
      return 'deleted a comment';
    case 'archived':
      return data.reason === 'auto' ? 'archived automatically (no activity)' : 'archived the issue';
    case 'unarchived':
      return 'unarchived the issue';
    case 'deleted':
      return 'deleted the issue';
    case 'restored':
      return 'restored the issue';
    case 'comment_resolved':
      return 'resolved a comment thread';
    case 'comment_unresolved':
      return 'reopened a comment thread';
    default: {
      const unknown: never = kind;
      return `changed the issue (${String(unknown)})`;
    }
  }
}
