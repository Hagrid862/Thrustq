/**
 * The overview above the chart of the Insights page (docs/product/insights.md, "Overview"): the open work now, what was
 * created and finished in the last twelve weeks, the cycle time and the age of what is open. The same issues as a chart
 * counts, from the local copy, under the same filters.
 */
import { addDays, type IssueStatus, isClosedStatus, issueStatusSchema } from '@thrustq/shared';
import { statusNames } from '../../components/status-icon';
import type { IssueFilters } from '../filters/model';
import type { Query } from '../store/query';
import { completedAt, elapsedDays, percentile, startedAt } from './compute';
import { OWN_STATUS_COLORS, visibleIssues } from './select';

/** The weeks of the trend. A week is seven days ending today, not a calendar week: the last one is never half empty. */
export const OVERVIEW_WEEKS = 12;
const PERIOD_DAYS = OVERVIEW_WEEKS * 7;

export type OverviewWeek = {
  /** The first and last day. */
  from: string;
  to: string;
  created: number;
  completed: number;
  /** The median cycle time of what was finished that week, in days; `null` when nothing was. */
  cycle: number | null;
};

export type OverviewStatus = { key: IssueStatus; name: string; color: string; count: number };

/** How long an open issue has been open: its label, and the first day of age past it. */
const AGES = [
  { key: 'week', label: '< 1 wk', words: 'under 1 week', below: 7 },
  { key: 'month', label: '1–4 wk', words: '1 to 4 weeks', below: 28 },
  { key: 'quarter', label: '1–3 mo', words: '1 to 3 months', below: 91 },
  { key: 'half', label: '3–6 mo', words: '3 to 6 months', below: 182 },
  { key: 'older', label: '6 mo +', words: 'over 6 months', below: Number.POSITIVE_INFINITY },
] as const;

export type OverviewAge = {
  key: string;
  label: string;
  words: string;
  /** The open issues of that age and their days, the oldest first. */
  issues: { id: string; value: number }[];
};

export type Overview =
  | { kind: 'loading' }
  | {
      kind: 'ready';
      /** Every issue the overview counts from; with none there is nothing to show. */
      total: number;
      today: string;
      open: number;
      statuses: OverviewStatus[];
      /** Oldest first. */
      weeks: OverviewWeek[];
      /** In the last twelve weeks, and in the twelve before them. */
      created: { now: number; before: number };
      completed: { now: number; before: number };
      /** The median in days; `null` when nothing that was started was finished then. */
      cycle: { now: number | null; before: number | null };
      ages: OverviewAge[];
    };

const median = (values: readonly number[]) => (values.length > 0 ? percentile(values, 0.5) : null);

export function selectOverview(
  query: Query,
  userId: string,
  filters: IssueFilters,
  today: string,
  now: string = new Date().toISOString(),
): Overview {
  // Without the Activity, still being read, what was finished when is not known.
  if (query.partial()) return { kind: 'loading' };

  const entries = visibleIssues(query, userId, filters, true);
  const first = addDays(today, 1 - PERIOD_DAYS);
  const earlier = addDays(first, -PERIOD_DAYS);
  const weeks = Array.from({ length: OVERVIEW_WEEKS }, (_, at) => ({
    from: addDays(first, at * 7),
    to: addDays(first, at * 7 + 6),
    created: 0,
    completed: 0,
    cycles: [] as number[],
  }));
  /** The week of a day of this period; `undefined` for an earlier day. A clock a little ahead counts as today. */
  const weekOf = (day: string) =>
    day < first
      ? undefined
      : weeks[Math.min(OVERVIEW_WEEKS - 1, Math.floor((Date.parse(day) - Date.parse(first)) / (7 * 86_400_000)))];

  const created = { now: 0, before: 0 };
  const completed = { now: 0, before: 0 };
  const cycles = { now: [] as number[], before: [] as number[] };
  const statuses = new Map<IssueStatus, number>();
  const ages: OverviewAge[] = AGES.map(({ key, label, words }) => ({ key, label, words, issues: [] }));
  let open = 0;

  for (const entry of entries) {
    const { issue } = entry;
    const made = issue.created_at.slice(0, 10);
    const week = weekOf(made);
    if (week) {
      week.created++;
      created.now++;
    } else if (made >= earlier) created.before++;

    if (!isClosedStatus(issue.status) && !issue.archived_at) {
      open++;
      statuses.set(issue.status, (statuses.get(issue.status) ?? 0) + 1);
      const days = elapsedDays(issue.created_at, now);
      const age = AGES.findIndex((each) => days < each.below);
      ages[age]?.issues.push({ id: issue.id, value: days });
    }

    const finished = completedAt(entry);
    if (finished === null) continue;
    const day = finished.slice(0, 10);
    if (day < earlier) continue;
    const started = startedAt(entry);
    const took = started === null ? null : elapsedDays(started, finished);
    const done = weekOf(day);
    if (done) {
      done.completed++;
      completed.now++;
      if (took !== null) {
        done.cycles.push(took);
        cycles.now.push(took);
      }
    } else {
      completed.before++;
      if (took !== null) cycles.before.push(took);
    }
  }

  for (const age of ages) age.issues.sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));

  return {
    kind: 'ready',
    total: entries.length,
    today,
    open,
    statuses: issueStatusSchema.options.flatMap((key) => {
      const count = statuses.get(key);
      return count ? [{ key, name: statusNames[key], color: OWN_STATUS_COLORS[key] as string, count }] : [];
    }),
    weeks: weeks.map(({ cycles: of, ...week }) => ({ ...week, cycle: median(of) })),
    created,
    completed,
    cycle: { now: median(cycles.now), before: median(cycles.before) },
    ages,
  };
}
