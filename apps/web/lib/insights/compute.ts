/**
 * The arithmetic of the Insights charts (#711, docs/product/insights.md): when an issue was started and finished, the
 * numbers of a group, the weeks and months of throughput and the days of a burn-up. Pure functions over the issues and
 * their `status_changed` entries in the local copy; dates are whole days in UTC.
 */
import { addDays, daysBetween, type IssueStatus, onOrBeforeWeekday, type SyncRow } from '@thrustq/shared';
import type { CycleDay } from '../cycle/history';
import type { Range } from './model';

type IssueNow = Pick<SyncRow<'issue'>, 'status' | 'created_at' | 'updated_at'> & { archived_at?: string | null };

export type StatusStep = { at: string; from: string; to: string };

export type TimedIssue = {
  issue: IssueNow;
  /** The status the server last sent, without the changes still queued. */
  confirmed: IssueStatus;
  /** The issue's status changes, oldest first. */
  steps: readonly StatusStep[];
};

/** The `status_changed` entries of an issue, oldest first. */
export function statusSteps(
  activity: readonly Pick<SyncRow<'activity_event'>, 'kind' | 'data' | 'created_at'>[],
): StatusStep[] {
  const steps: StatusStep[] = [];
  for (const event of activity) {
    if (event.kind !== 'status_changed') continue;
    const { from, to } = event.data as { from?: unknown; to?: unknown };
    if (typeof from === 'string' && typeof to === 'string') steps.push({ at: event.created_at, from, to });
  }
  return steps.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

const isStarted = (status: string) => status === 'in_progress' || status === 'in_review';

/**
 * When a Done issue was finished: the last change to Done. One made as Done has no change and was finished when it was
 * made; one whose change is still queued (or not pulled yet) was finished when it was last updated. `null` when the issue
 * is not Done now.
 */
export function completedAt({ issue, confirmed, steps }: TimedIssue): string | null {
  if (issue.status !== 'done') return null;
  const last = steps.at(-1);
  if (confirmed !== 'done') return issue.updated_at;
  if (!last) return issue.created_at;
  return last.to === 'done' ? last.at : issue.updated_at;
}

/**
 * When work on an issue first began: when it first became In Progress or In Review, or when it was made if it was made
 * that way. `null` when it never did.
 */
export function startedAt({ issue, confirmed, steps }: TimedIssue): string | null {
  const first = steps[0];
  // `confirmed`, not the status shown: one made In Progress and marked Done with the change still queued has started.
  if (isStarted(first ? first.from : confirmed)) return issue.created_at;
  return steps.find((step) => isStarted(step.to))?.at ?? null;
}

const DAY_MS = 86_400_000;

/** The days, with fractions, from one timestamp to another; never below zero. */
export function elapsedDays(from: string, to: string): number {
  return Math.max(0, (Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** A stretch of time an issue spent in one status; the last one runs to `now`. */
export type Stay = { status: string; from: string; to: string };

/**
 * The stays of an issue, oldest first. A change still queued counts from the issue's last update, as `completedAt`. An
 * archived issue is not waiting any more: its last stay ends when it was archived.
 */
export function statusStays({ issue, confirmed, steps }: TimedIssue, now: string): Stay[] {
  const stays: Stay[] = [];
  let status = steps[0]?.from ?? confirmed;
  let from = issue.created_at;
  const change = (to: string, at: string) => {
    stays.push({ status, from, to: at });
    status = to;
    from = at;
  };
  for (const step of steps) change(step.to, step.at);
  if (issue.status !== status) change(issue.status, issue.updated_at);
  stays.push({ status, from, to: issue.archived_at ?? now });
  return stays;
}

/** All the days an issue was in `status`, and when it last was; `null` when it never was. */
export function timeInStatus(timed: TimedIssue, status: string, now: string): { days: number; last: string } | null {
  let days = 0;
  let last: string | null = null;
  for (const stay of statusStays(timed, now)) {
    if (stay.status !== status) continue;
    days += elapsedDays(stay.from, stay.to);
    last = stay.to;
  }
  return last === null ? null : { days, last };
}

/** The first day of a range that ends on `today`; `null` for all time. */
export function rangeStart(range: Range, today: string): string | null {
  const days = { '4w': 28, '12w': 84, '6m': 182, '12m': 365, all: null }[range];
  return days === null ? null : addDays(today, 1 - days);
}

export function inRange(timestamp: string, from: string | null, today: string): boolean {
  const date = timestamp.slice(0, 10);
  return from === null || (date >= from && date <= today);
}

/** The value `share` of the way through the sorted values (0.5 the median), between the two around it. 0 for none. */
export function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * share;
  const below = Math.floor(at);
  const low = sorted[below] as number;
  const high = sorted[Math.min(below + 1, sorted.length - 1)] as number;
  return low + (high - low) * (at - below);
}

export const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export type DurationStats = { issues: number; median: number; average: number; p75: number };

export function durationStats(values: readonly number[]): DurationStats {
  return {
    issues: values.length,
    median: percentile(values, 0.5),
    average: values.length > 0 ? sum(values) / values.length : 0,
    p75: percentile(values, 0.75),
  };
}

/** One thing a chart adds up: the groups it counts in and what it brings (1, its points, or its days). */
export type Record_ = { slices: readonly string[]; segments: readonly string[]; value: number };

/** The record of one issue, and the day the range is about for it: where it is on a scatter plot. */
export type IssueRecord = Record_ & { id: string; date: string };

/**
 * The issues behind a part of a chart: those of one bar (`slice`), of one of its segments (`segments`, any of them), or
 * of the whole chart (neither). Each once, the largest value first, then the latest.
 */
export function recordsBehind(
  records: readonly IssueRecord[],
  slice: string | null,
  segments: readonly string[] | null,
): IssueRecord[] {
  return records
    .filter(
      (record) =>
        (slice === null || record.slices.includes(slice)) &&
        (segments === null || record.segments.some((segment) => segments.includes(segment))),
    )
    .sort((a, b) => b.value - a.value || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export type Group = { values: number[]; segments: Map<string, number[]> };

/** The records under each slice key, and within it under each segment key. An issue with two labels is in both. */
export function groupRecords(records: readonly Record_[]): Map<string, Group> {
  const groups = new Map<string, Group>();
  for (const record of records) {
    for (const slice of record.slices) {
      let group = groups.get(slice);
      if (!group) {
        group = { values: [], segments: new Map() };
        groups.set(slice, group);
      }
      group.values.push(record.value);
      for (const segment of record.segments) {
        const values = group.segments.get(segment);
        if (values) values.push(record.value);
        else group.segments.set(segment, [record.value]);
      }
    }
  }
  return groups;
}

/** Weeks start on Monday. Ranges of a year or more are read by the month. */
export const bucketUnit = (range: Range): 'week' | 'month' => (range === '12m' || range === 'all' ? 'month' : 'week');

export function bucketOf(date: string, unit: 'week' | 'month'): string {
  return unit === 'week' ? onOrBeforeWeekday(date, 1) : `${date.slice(0, 7)}-01`;
}

/** Every week or month from the one of `from` to the one of `to`, the empty ones too. */
export function buckets(from: string, to: string, unit: 'week' | 'month'): string[] {
  const list: string[] = [];
  const last = bucketOf(to, unit);
  for (let start = bucketOf(from, unit); start <= last; ) {
    list.push(start);
    start = unit === 'week' ? addDays(start, 7) : bucketOf(addDays(start, 32), 'month');
  }
  return list;
}

/** A burn-up over all time is held to this many days, the latest ones. */
export const BURNUP_MAX_DAYS = 1_100;

/**
 * Scope, started and completed issues at the end of each day from `from` to `today`, as `cycleDays` counts them: the
 * scope is what had been made by then and wasn't Canceled, Duplicate or in Triage; today reads the issues as they are. One pass over each
 * issue's history, so it stays linear with many issues and a long range.
 */
export function burnupDays(issues: readonly TimedIssue[], from: string | null, today: string): CycleDay[] {
  let start = from;
  if (start === null) {
    start = today;
    for (const { issue } of issues) if (issue.created_at.slice(0, 10) < start) start = issue.created_at.slice(0, 10);
    const earliest = addDays(today, 1 - BURNUP_MAX_DAYS);
    if (start < earliest) start = earliest;
  }
  const length = daysBetween(start, today) + 1;
  // How each count changes at the start of a day; the running sum is the count at its end.
  const scope = new Int32Array(length + 1);
  const started = new Int32Array(length + 1);
  const completed = new Int32Array(length + 1);
  /** Counts `status` on the days `[first, end)`. */
  const add = (status: string, first: number, end: number) => {
    const a = Math.max(0, first);
    const b = Math.min(length, end);
    if (a >= b || status === 'canceled' || status === 'duplicate' || status === 'triage') return;
    const also = status === 'done' ? completed : isStarted(status) ? started : null;
    for (const counts of also ? [scope, also] : [scope]) {
      counts[a] = (counts[a] as number) + 1;
      counts[b] = (counts[b] as number) - 1;
    }
  };

  const index = (timestamp: string) => daysBetween(start, timestamp.slice(0, 10));
  for (const { issue, confirmed, steps } of issues) {
    let status = steps[0]?.from ?? confirmed;
    let since = index(issue.created_at);
    for (const step of steps) {
      const day = index(step.at);
      // Up to the day before the change; the last change of a day is what the day ends with.
      add(status, since, Math.min(day, length - 1));
      since = Math.max(since, day);
      status = step.to;
    }
    add(status, since, length - 1);
    add(issue.status, Math.max(index(issue.created_at), length - 1), length);
  }

  const days: CycleDay[] = [];
  let [all, going, done] = [0, 0, 0];
  for (let at = 0; at < length; at++) {
    all += scope[at] as number;
    going += started[at] as number;
    done += completed[at] as number;
    days.push({ date: addDays(start, at), scope: all, started: going, completed: done });
  }
  return days;
}
