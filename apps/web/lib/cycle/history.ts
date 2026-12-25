/**
 * A cycle's history day by day, for its burn-up chart, the velocity and the capacity (#705, docs/product/cycles.md).
 * Nothing is stored for it: it is read back from the issues and their Activity in the local copy, so it needs no
 * network and counts only the issues the person can see (P2). Everything counts issues.
 *
 * An issue's cycle and status at the end of a day are what its `cycle_changed`, `cycle_rollover` and `status_changed`
 * entries say: after the last entry up to then, or before the first one later (`data.from`), or, with no entry at all,
 * what the issue has now. Today reads the issue as it is, so a change shows before its entry is pulled; the days before
 * read what the server last sent (`confirmed`), which a change still queued has not rewritten.
 *
 * The last day of a finished cycle also takes in the day after it, for an issue that is still in the cycle: what was
 * unfinished has moved on by then, so what stayed was done for this cycle. That is work finished on the day an owner
 * ended the cycle (yesterday becomes its last day), or before the hourly job ran.
 */
import { addDays, type SyncRow } from '@thrustq/shared';

export type CycleDay = {
  /** `YYYY-MM-DD`, UTC. The counts are those at the end of it. */
  date: string;
  /** Issues in the cycle, canceled ones left out. */
  scope: number;
  /** Of them, those in progress or in review. */
  started: number;
  /** Of them, those done. */
  completed: number;
};

type IssueNow = Pick<SyncRow<'issue'>, 'status' | 'cycle_id' | 'created_at'>;

export type HistoryIssue = {
  issue: IssueNow;
  /** The issue without the changes still queued; left out for one that only exists as a queued change. */
  confirmed?: IssueNow;
  /** The issue's Activity, oldest first (only the cycle and status entries are read). */
  activity: readonly Pick<SyncRow<'activity_event'>, 'kind' | 'data' | 'created_at'>[];
};

type Dated = Pick<SyncRow<'cycle'>, 'id' | 'starts_on' | 'ends_on'>;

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

  for (const { issue, confirmed = issue, activity } of issues) {
    const stayed = cycle.ends_on < today && confirmed.cycle_id === cycle.id;
    const cycles = stepsOf(activity, ['cycle_changed', 'cycle_rollover']);
    const statuses = stepsOf(activity, ['status_changed']);
    for (const day of days) {
      const until = `${stayed && day.date === cycle.ends_on ? addDays(day.date, 1) : day.date}T23:59:59.999Z`;
      const live = day.date === today;
      if (!live && issue.created_at > until) continue;
      const cycleId = live ? issue.cycle_id : valueAt(cycles, until, confirmed.cycle_id);
      if (cycleId !== cycle.id) continue;
      const status = live ? issue.status : valueAt(statuses, until, confirmed.status);
      if (status === 'canceled' || status === 'duplicate' || status === 'triage') continue;
      day.scope++;
      if (status === 'done') day.completed++;
      else if (status === 'in_progress' || status === 'in_review') day.started++;
    }
  }
  return days;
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
