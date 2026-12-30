// What a cycle held and how far it got, worked out from its issues and their Activity (docs/product/cycles.md, #705).
// Nothing is stored for it. The web app reads it from the local copy and the API from the database, so both use this
// one rule; each gives it only the issues the person can see (P2). Everything here is pure.
//
// An issue's cycle and status at the end of a day are what its `cycle_changed`, `cycle_rollover` and `status_changed`
// entries say: after the last entry up to then, or before the first one later (`data.from`), or, with no entry at all,
// what the issue has now. Today reads the issue as it is, so a change shows before its entry is pulled; the days before
// read what the server last sent (`confirmed`), which a change still queued has not rewritten.
//
// The last day of a finished cycle also takes in the day after it, for an issue that is still in the cycle: what was
// unfinished has moved on by then, so what stayed was done for this cycle. That is work finished on the day an owner
// ended the cycle (yesterday becomes its last day), or before the hourly job ran.

import { addDays } from './cycle.js';
import { type IssuePriority, issuePrioritySchema } from './issue-priority.js';
import { type IssueStatus, isDroppedStatus } from './issue-status.js';

export type CycleCounts = {
  /** Issues in the cycle. Canceled, duplicate and triage ones are left out, as from all progress. */
  scope: number;
  /** Of them, those in progress or in review. */
  started: number;
  /** Of them, those done. */
  completed: number;
};

export type CycleDay = CycleCounts & {
  /** `YYYY-MM-DD`, UTC. The counts are those at the end of it. */
  date: string;
};

type IssueNow = { readonly status: IssueStatus; readonly cycle_id: string | null; readonly created_at: string };

export type HistoryIssue = {
  issue: IssueNow;
  /** The issue without the changes still queued; left out for one that only exists as a queued change. */
  confirmed?: IssueNow;
  /** The issue's Activity, oldest first (only the cycle and status entries are read). */
  activity: readonly { readonly kind: string; readonly data: unknown; readonly created_at: string }[];
};

/** Where a cycle is in time on `today`: the end day belongs to it, and ISO dates compare as strings. */
export type CycleStage = 'current' | 'upcoming' | 'past';

export function cycleStage(cycle: { readonly starts_on: string; readonly ends_on: string }, today: string): CycleStage {
  if (today < cycle.starts_on) return 'upcoming';
  return today > cycle.ends_on ? 'past' : 'current';
}

type Dated = { readonly id: string; readonly starts_on: string; readonly ends_on: string };

type Step = { at: string; from: unknown; to: unknown };

/** The value a field had at `until` (a timestamp), given its changes, oldest first, and what it holds now. */
function valueAt(steps: readonly Step[], until: string, now: unknown): unknown {
  const first = steps[0];
  if (!first) return now;
  let value = first.from;
  for (const step of steps) {
    if (step.at > until) break;
    value = step.to;
  }
  return value;
}

function stepsOf(activity: HistoryIssue['activity'], kinds: readonly string[]): Step[] {
  const steps: Step[] = [];
  for (const event of activity) {
    if (!kinds.includes(event.kind)) continue;
    const data = event.data as { from?: unknown; to?: unknown };
    steps.push({ at: event.created_at, from: data.from ?? null, to: data.to ?? null });
  }
  return steps;
}

/** Whether an issue with this status is part of a cycle's scope. */
const counts = (status: IssueStatus): boolean => status !== 'triage' && !isDroppedStatus(status);

/** Reads one issue's history: the status it counted with in the cycle at the end of a day, `null` when it didn't. */
function standingReader(cycle: Dated, today: string, { issue, confirmed = issue, activity }: HistoryIssue) {
  const stayed = cycle.ends_on < today && confirmed.cycle_id === cycle.id;
  const cycles = stepsOf(activity, ['cycle_changed', 'cycle_rollover']);
  const statuses = stepsOf(activity, ['status_changed']);
  return (date: string): IssueStatus | null => {
    const until = `${stayed && date === cycle.ends_on ? addDays(date, 1) : date}T23:59:59.999Z`;
    const live = date === today;
    if (!live && issue.created_at > until) return null;
    const cycleId = live ? issue.cycle_id : valueAt(cycles, until, confirmed.cycle_id);
    if (cycleId !== cycle.id) return null;
    const status = (live ? issue.status : valueAt(statuses, until, confirmed.status)) as IssueStatus;
    return counts(status) ? status : null;
  };
}

function tally(into: CycleCounts, status: IssueStatus): void {
  into.scope++;
  if (status === 'done') into.completed++;
  else if (status === 'in_progress' || status === 'in_review') into.started++;
}

/**
 * The days of `cycle` from its first one to its last or to `today`, whichever comes first; none for a cycle that has not
 * started. `issues` are those that are, or ever were, in it.
 */
export function cycleDays(cycle: Dated, issues: readonly HistoryIssue[], today: string): CycleDay[] {
  const last = today < cycle.ends_on ? today : cycle.ends_on;
  const days: CycleDay[] = [];
  for (let date = cycle.starts_on; date <= last; date = addDays(date, 1)) {
    days.push({ date, scope: 0, started: 0, completed: 0 });
  }
  if (days.length === 0) return days;

  for (const history of issues) {
    const statusOn = standingReader(cycle, today, history);
    for (const day of days) {
      const status = statusOn(day.date);
      if (status !== null) tally(day, status);
    }
  }
  return days;
}

/**
 * The issues that make up the cycle, each with the status it counts with: as they are for a running or upcoming cycle,
 * and for a finished one as they stood at the end of its last day, those that have since rolled over included.
 */
export function cycleStanding<T extends HistoryIssue>(
  cycle: Dated,
  issues: readonly T[],
  today: string,
): { item: T; status: IssueStatus }[] {
  const standing: { item: T; status: IssueStatus }[] = [];
  for (const item of issues) {
    let status: IssueStatus | null;
    if (today < cycle.starts_on) {
      status = item.issue.cycle_id === cycle.id && counts(item.issue.status) ? item.issue.status : null;
    } else {
      status = standingReader(cycle, today, item)(today < cycle.ends_on ? today : cycle.ends_on);
    }
    if (status !== null) standing.push({ item, status });
  }
  return standing;
}

export function cycleCounts(statuses: Iterable<IssueStatus>): CycleCounts {
  const total = { scope: 0, started: 0, completed: 0 };
  for (const status of statuses) tally(total, status);
  return total;
}

/** The same three numbers in estimate points; `null` when nothing is estimated. */
export function cyclePoints(
  issues: Iterable<{ readonly status: IssueStatus; readonly estimate: number | null }>,
): CycleCounts | null {
  const total = { scope: 0, started: 0, completed: 0 };
  for (const { status, estimate } of issues) {
    const points = estimate ?? 0;
    total.scope += points;
    if (status === 'done') total.completed += points;
    else if (status === 'in_progress' || status === 'in_review') total.started += points;
  }
  return total.scope > 0 ? total : null;
}

/** One issue of a cycle as the breakdown reads it. */
export type CycleBreakdownIssue = {
  readonly status: IssueStatus;
  readonly assigneeId: string | null;
  readonly priority: IssuePriority;
  readonly projectId: string;
  readonly labelIds: readonly string[];
};

/** The counts of the issues that share one value; `key` is `null` for "none" (no assignee, no label). */
export type CycleSlice = CycleCounts & { key: string | null };

export type CycleBreakdown = {
  assignees: CycleSlice[];
  /** An issue counts under each of its labels, so these can add up to more than the scope. */
  labels: CycleSlice[];
  /** Highest priority first. */
  priorities: CycleSlice[];
  projects: CycleSlice[];
};

function slices(
  issues: readonly CycleBreakdownIssue[],
  keysOf: (issue: CycleBreakdownIssue) => readonly (string | null)[],
): CycleSlice[] {
  const found = new Map<string | null, CycleSlice>();
  for (const issue of issues) {
    for (const key of keysOf(issue)) {
      let slice = found.get(key);
      if (!slice) {
        slice = { key, scope: 0, started: 0, completed: 0 };
        found.set(key, slice);
      }
      tally(slice, issue.status);
    }
  }
  return [...found.values()];
}

/** How the scope splits by assignee, label, priority and project. Only the priorities come in order. */
export function cycleBreakdown(issues: readonly CycleBreakdownIssue[]): CycleBreakdown {
  const rank = (key: string | null) => issuePrioritySchema.options.indexOf(key as IssuePriority);
  return {
    assignees: slices(issues, (issue) => [issue.assigneeId]),
    labels: slices(issues, (issue) => (issue.labelIds.length > 0 ? issue.labelIds : [null])),
    priorities: slices(issues, (issue) => [issue.priority]).sort((a, b) => rank(a.key) - rank(b.key)),
    projects: slices(issues, (issue) => [issue.projectId]),
  };
}

/** Slices with what people read for them, the largest first; "none" goes last among equals. */
export function namedSlices(
  found: readonly CycleSlice[],
  nameOf: (key: string | null) => string,
): (CycleSlice & { name: string })[] {
  return found
    .map((slice) => ({ ...slice, name: nameOf(slice.key) }))
    .sort(
      (a, b) =>
        b.scope - a.scope || Number(a.key === null) - Number(b.key === null) || a.name.localeCompare(b.name, 'en'),
    );
}

/** How many past cycles the velocity is taken over. */
export const VELOCITY_CYCLES = 3;

export type Velocity = {
  /** Issues completed per cycle, the mean of the last cycles rounded to a whole issue. */
  issues: number;
  /** How many cycles it is taken over, 1 to 3. */
  cycles: number;
};

/**
 * The team's velocity, and so the capacity of a coming cycle: the mean of what the last three finished cycles completed.
 * `completed` is what each finished cycle completed, the latest first. `null` before a first cycle has finished.
 */
export function velocityOf(completed: readonly number[]): Velocity | null {
  const latest = completed.slice(0, VELOCITY_CYCLES);
  if (latest.length === 0) return null;
  return { issues: Math.round(latest.reduce((sum, count) => sum + count, 0) / latest.length), cycles: latest.length };
}

/** "120%" of the capacity that a scope takes; `null` when the capacity is nothing. */
export function capacityUsed(scope: number, velocity: Velocity | null): number | null {
  return velocity && velocity.issues > 0 ? Math.round((scope / velocity.issues) * 100) : null;
}
