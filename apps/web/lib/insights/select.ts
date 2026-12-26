/**
 * A chart of the Insights page (#711), worked out from the local copy: no request, so it works offline and counts only
 * the issues the person can see (docs/product/insights.md). The server sends only those, and each project is checked
 * again here, as the cycle pages do.
 */
import {
  addDays,
  cycleLabel,
  type EstimateScale,
  isClosedStatus,
  issuePrioritySchema,
  issueStatusSchema,
  type SyncRow,
} from '@thrustq/shared';
import { priorityNames } from '../../components/priority-icon';
import { statusNames } from '../../components/status-icon';
import { shortDate } from '../cycle/cycles';
import type { CycleDay } from '../cycle/history';
import { type IssueFilters, isFiltering } from '../filters/model';
import { estimateName } from '../issue/estimate';
import { applicableLabels } from '../issue/label-groups';
import {
  canSeeProject,
  issueFilterTest,
  personLabel,
  type Query,
  selectLabels,
  selectWorkspaceRole,
} from '../store/query';
import {
  bucketOf,
  buckets,
  bucketUnit,
  burnupDays,
  completedAt,
  type DurationStats,
  durationStats,
  elapsedDays,
  groupRecords,
  type IssueRecord,
  inRange,
  percentile,
  rangeStart,
  type StatusStep,
  startedAt,
  statusSteps,
  sum,
  type TimedIssue,
  timeInStatus,
} from './compute';
import { type Dimension, type InsightConfig, isSliced } from './model';

export type Unit = 'issues' | 'points' | 'days';

/** One segment within a row. `value` is in the chart's unit (a median for days). */
export type Cell = { key: string; name: string; value: number; issues: number };

/** One bar: a slice, or a week or month of throughput. */
export type Row = {
  key: string;
  name: string;
  value: number;
  issues: number;
  cells: Cell[];
  /** The colour of a status or a priority when the chart is sliced by it. */
  color?: string;
};

/** A colour of a stacked bar and what it stands for; `keys` are the segments it covers. */
export type Series = { key: string; name: string; color: string; keys: readonly string[] };

export type BarsResult = {
  kind: 'bars' | 'columns';
  unit: Unit;
  rows: Row[];
  /** Every segment a row has a cell for, in order: the columns of the table. Empty without segments. */
  segments: { key: string; name: string }[];
  /** The legend of stacked bars; empty without segments, and for days (segments are bars of their own there). */
  series: Series[];
  /** The issues the chart counts, each once. */
  issues: number;
  /** Their count or their points; for days, the median. */
  total: number;
  stats: DurationStats | null;
  notes: string[];
  /** One per issue counted: what is behind each bar. */
  records: IssueRecord[];
};

/**
 * One dot: an issue's days (`value`) on its day, in the colour of its first segment. `segment` is the name of that
 * colour, which may be "Other"; `segmentNames` are all the segments the issue is in, for the CSV file.
 */
export type Point = IssueRecord & { color: string; segment: string | null; segmentNames: readonly string[] };

/** Past this many dots they are one smear and slow to draw. */
export const SCATTER_MAX = 1_500;

export type ScatterResult = {
  kind: 'scatter';
  unit: 'days';
  /** Oldest first. */
  points: Point[];
  /** The dots on screen and in the picture: at most `SCATTER_MAX` of `points`, which are the ones `kept` names. */
  drawn: Point[];
  kept: 'oldest' | 'latest';
  /** The first and last day of the horizontal axis. */
  from: string;
  to: string;
  series: Series[];
  issues: number;
  stats: DurationStats;
  notes: string[];
};

export type InsightResult =
  | { kind: 'loading' }
  | { kind: 'burnup'; days: CycleDay[]; issues: number; today: string }
  | BarsResult
  | ScatterResult;

type Entry = TimedIssue & {
  issue: SyncRow<'issue'>;
  project: SyncRow<'project'>;
  /** The scale of the issue's team, and its estimate: `null` without one, or while the team has estimates off. */
  scale: EstimateScale;
  estimate: number | null;
};

type Activity = readonly SyncRow<'activity_event'>[];

/** Kept for as long as the store hands out the same Activity rows: the cards of a dashboard work it out once. */
const histories = new WeakMap<Activity, ReadonlyMap<string, StatusStep[]>>();

/** The status changes of every issue that has any. */
function statusHistory(events: Activity): ReadonlyMap<string, StatusStep[]> {
  const known = histories.get(events);
  if (known) return known;
  const byIssue = new Map<string, SyncRow<'activity_event'>[]>();
  for (const event of events) {
    if (event.kind !== 'status_changed') continue;
    const of = byIssue.get(event.issue_id);
    if (of) of.push(event);
    else byIssue.set(event.issue_id, [event]);
  }
  const history = new Map([...byIssue].map(([issueId, of]) => [issueId, statusSteps(of)]));
  histories.set(events, history);
  return history;
}

/** The issues of the projects the person can see that pass the filters. Archived ones count; deleted ones are gone. */
export function visibleIssues(query: Query, userId: string, filters: IssueFilters, withHistory: boolean): Entry[] {
  const role = selectWorkspaceRole(query, userId);
  const projects = new Map(
    query
      .rows('project')
      .filter((project) => canSeeProject(query, project, userId, role))
      .map((project) => [project.id, project]),
  );
  const history = withHistory ? statusHistory(query.rows('activity_event')) : null;
  const passes = isFiltering(filters) ? issueFilterTest(query, filters) : null;
  const entries: Entry[] = [];
  for (const issue of query.rows('issue')) {
    const project = projects.get(issue.project_id);
    if (!project || (passes && !passes(issue))) continue;
    const scale = query.row('team', project.team_id)?.estimate_scale ?? 'none';
    entries.push({
      issue,
      project,
      scale,
      estimate: scale === 'none' ? null : issue.estimate,
      // Not `confirmedRow`: a dependency per issue says nothing the `issue` table's own does not.
      confirmed: (withHistory && query.peekConfirmed('issue', issue.id)?.status) || issue.status,
      steps: history?.get(issue.id) ?? [],
    });
  }
  return entries;
}

/** How the issues are told apart by a dimension: the groups an issue counts in (`''` is "none"), and their names. */
type Grouping = {
  keys: (entry: Entry) => readonly string[];
  name: (key: string) => string;
  /** The order of the keys when the dimension has one of its own; without it the largest group comes first. */
  order?: (a: string, b: string) => number;
};

const NONE = [''] as const;
const one = (key: string | null | undefined): readonly string[] => (key ? [key] : NONE);
const rank = (keys: readonly string[]) => (a: string, b: string) => keys.indexOf(a) - keys.indexOf(b);

function grouping(query: Query, dimension: Dimension): Grouping {
  const teamName = (teamId: string) => query.row('team', teamId)?.name ?? 'Unknown team';
  const person = (none: string) => (key: string) => {
    if (!key) return none;
    const user = query.row('user', key);
    return user ? personLabel(user) : 'Unknown member';
  };
  switch (dimension) {
    case 'status':
      return {
        keys: ({ issue }) => [issue.status],
        name: (key) => statusNames[key as keyof typeof statusNames],
        order: rank(issueStatusSchema.options),
      };
    case 'priority':
      return {
        keys: ({ issue }) => [issue.priority],
        name: (key) => priorityNames[key as keyof typeof priorityNames],
        order: rank(issuePrioritySchema.options),
      };
    case 'assignee':
      return { keys: ({ issue }) => one(issue.assignee_id), name: person('Unassigned') };
    case 'creator':
      return { keys: ({ issue }) => [issue.creator_id], name: person('Unknown member') };
    case 'label': {
      const byIssue = new Map<string, string[]>();
      for (const link of query.rows('issue_label')) {
        const of = byIssue.get(link.issue_id);
        if (of) of.push(link.label_id);
        else byIssue.set(link.issue_id, [link.label_id]);
      }
      const names = new Map(applicableLabels(selectLabels(query)).map(({ label, name }) => [label.id, name]));
      return {
        keys: ({ issue }) => {
          const known = (byIssue.get(issue.id) ?? []).filter((id) => names.has(id));
          return known.length > 0 ? known : NONE;
        },
        name: (key) => (key ? (names.get(key) as string) : 'No label'),
      };
    }
    case 'project':
      return {
        keys: ({ project }) => [project.id],
        name: (key) => {
          const project = query.row('project', key);
          if (!project) return 'Unknown project';
          // Every team has a "Triage": the team's name tells them apart.
          const team = query.row('team', project.team_id);
          return team?.default_project_id === project.id ? `${team.name} · ${project.name}` : project.name;
        },
      };
    case 'team':
      return { keys: ({ project }) => [project.team_id], name: teamName };
    case 'cycle':
      return {
        keys: ({ issue }) => one(issue.cycle_id),
        name: (key) => {
          if (!key) return 'No cycle';
          const cycle = query.row('cycle', key);
          return cycle ? `${teamName(cycle.team_id)} · ${cycleLabel(cycle)}` : 'Unknown cycle';
        },
        order: (a, b) =>
          (query.row('cycle', a)?.starts_on ?? '9999').localeCompare(query.row('cycle', b)?.starts_on ?? '9999'),
      };
    case 'milestone':
      return {
        keys: ({ issue }) => one(issue.milestone_id),
        name: (key) => {
          if (!key) return 'No milestone';
          const milestone = query.row('milestone', key);
          if (!milestone) return 'Unknown milestone';
          return `${query.row('project', milestone.project_id)?.name ?? 'Unknown project'} · ${milestone.name}`;
        },
      };
    case 'estimate':
      return {
        // The number, then how its team reads it: "M" of a T-shirt team is not "3 points" of another.
        keys: ({ estimate, scale }) => one(estimate === null ? null : `${estimate}:${estimateName(scale, estimate)}`),
        name: (key) => (key ? key.slice(key.indexOf(':') + 1) : 'No estimate'),
        order: (a, b) =>
          (a ? Number.parseInt(a, 10) : Number.MAX_SAFE_INTEGER) -
            (b ? Number.parseInt(b, 10) : Number.MAX_SAFE_INTEGER) || a.localeCompare(b),
      };
  }
}

/** Fixed order (checked for colour-blind separation on both themes); everything past them folds into "Other". */
const PALETTE = ['bg-label-blue', 'bg-label-green', 'bg-label-purple', 'bg-label-orange'] as const;
/** Exactly five are all named, rather than one of them being "Other". */
const FIFTH_COLOR = 'bg-label-red';
const OTHER_COLOR = 'bg-text-tertiary';
const NONE_COLOR = 'bg-border-strong';
/**
 * A status and a priority wear the colours their icons have. Canceled and Duplicate have the grey of Backlog on their
 * icons, which tell them apart by shape; here they are lighter steps of it.
 */
export const OWN_STATUS_COLORS: Readonly<Record<string, string>> = {
  backlog: 'bg-status-backlog',
  todo: 'bg-status-todo',
  in_progress: 'bg-status-in-progress',
  in_review: 'bg-status-in-review',
  done: 'bg-status-done',
  canceled: 'bg-status-canceled/45',
  duplicate: 'bg-status-canceled/25',
  triage: 'bg-label-orange',
};
const OWN_COLORS: Partial<Record<Dimension, Readonly<Record<string, string>>>> = {
  status: OWN_STATUS_COLORS,
  priority: {
    urgent: 'bg-priority-urgent',
    high: 'bg-label-orange',
    medium: 'bg-label-blue',
    low: 'bg-label-green',
    none: 'bg-text-tertiary',
  },
};

/** Sorts keys by the dimension's own order, or the largest first; "none" comes last either way. */
function sortKeys(keys: string[], by: Grouping, sizeOf: (key: string) => number): string[] {
  return keys.sort((a, b) => {
    if (!a || !b) return a === b ? 0 : a ? -1 : 1;
    return by.order?.(a, b) || (by.order ? 0 : sizeOf(b) - sizeOf(a)) || by.name(a).localeCompare(by.name(b));
  });
}

function seriesOf(dimension: Dimension, by: Grouping, sizes: ReadonlyMap<string, number>): Series[] {
  const size = (key: string) => sizes.get(key) ?? 0;
  const own = OWN_COLORS[dimension];
  if (own) {
    return sortKeys([...sizes.keys()], by, size).map((key) => ({
      key,
      name: by.name(key),
      color: own[key] ?? OTHER_COLOR,
      keys: [key],
    }));
  }
  // "None" is not one of the things compared: it takes no colour, and comes after them.
  const largest = [...sizes.keys()]
    .filter((key) => key !== '')
    .sort((a, b) => size(b) - size(a) || by.name(a).localeCompare(by.name(b)));
  const named = largest.length > PALETTE.length + 1 ? PALETTE.length : largest.length;
  const series: Series[] = sortKeys(largest.slice(0, named), by, size).map((key, at) => ({
    key,
    name: by.name(key),
    color: PALETTE[at] ?? FIFTH_COLOR,
    keys: [key],
  }));
  if (sizes.has('')) series.push({ key: '', name: by.name(''), color: NONE_COLOR, keys: [''] });
  if (named < largest.length) {
    series.push({ key: 'other', name: 'Other', color: OTHER_COLOR, keys: largest.slice(named) });
  }
  return series;
}

/** The colour of a chart without segments. */
export const PLAIN_COLOR = 'bg-label-blue';

/** `value` is what the piece counts, `size` how much of the bar it takes; `keys` are the segments it covers. */
export type BarPart = {
  key: string;
  name: string;
  color: string;
  value: number;
  size: number;
  keys: readonly string[] | null;
};

/** The coloured pieces of a bar: the legend's series, or the whole value without segments. */
export function partsOf(row: Row, series: readonly Series[]): BarPart[] {
  if (series.length === 0) {
    const color = row.color ?? PLAIN_COLOR;
    return [{ key: 'all', name: row.name, color, value: row.value, size: row.value, keys: null }];
  }
  const parts = series.flatMap(({ key, name, color, keys }) => {
    const value = row.cells.reduce((total, cell) => (keys.includes(cell.key) ? total + cell.value : total), 0);
    return value > 0 ? [{ key, name, color, value, keys }] : [];
  });
  // An issue with two labels is in two pieces but in the row once: the pieces share the row's own length.
  const counted = parts.reduce((total, part) => total + part.value, 0);
  return parts.map((part) => ({ ...part, size: (part.value * row.value) / counted }));
}

/** How many records each segment has. */
function countBy(records: readonly IssueRecord[]): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const record of records) {
    for (const key of record.segments) sizes.set(key, (sizes.get(key) ?? 0) + 1);
  }
  return sizes;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function selectInsight(
  query: Query,
  userId: string,
  config: InsightConfig,
  filters: IssueFilters,
  today: string,
  now: string = new Date().toISOString(),
): InsightResult {
  const { measure, range, scatter } = config;
  const overTime = measure !== 'count' && measure !== 'points' && measure !== 'age';
  // Without the Activity, still being read, the past would read as the present.
  if (overTime && query.partial()) return { kind: 'loading' };

  const entries = visibleIssues(query, userId, filters, overTime);
  const bucket = bucketUnit(range);
  const start = rangeStart(range, today);
  // A column is a whole week or month, so throughput reaches back to the start of the first one.
  const from = measure === 'throughput' && start !== null ? bucketOf(start, bucket) : start;
  if (measure === 'burnup')
    return { kind: 'burnup', days: burnupDays(entries, from, today), issues: entries.length, today };

  const sliced = isSliced(config) ? grouping(query, config.slice) : null;
  const segmented = config.segment ? grouping(query, config.segment) : null;
  const unit: Unit =
    measure === 'points' ? 'points' : measure === 'count' || measure === 'throughput' ? 'issues' : 'days';
  const notes: string[] = [];
  const records: IssueRecord[] = [];
  let neverStarted = 0;
  let unestimated = 0;
  let earliest = today;

  for (const entry of entries) {
    let value = 1;
    let date = entry.issue.created_at;
    let slices: readonly string[] | null = null;
    if (measure === 'count' || measure === 'points') {
      if (!inRange(date, from, today)) continue;
      if (measure === 'points') {
        if (entry.estimate === null) {
          unestimated++;
          continue;
        }
        value = entry.estimate;
      }
    } else if (measure === 'age') {
      // Open work only: a closed or archived issue is not waiting any more.
      if (isClosedStatus(entry.issue.status) || entry.issue.archived_at || !inRange(date, from, today)) continue;
      value = elapsedDays(date, now);
    } else if (measure === 'status_time') {
      const spent = timeInStatus(entry, config.status, now);
      if (spent === null || !inRange(spent.last, from, addDays(today, 1))) continue;
      value = spent.days;
      date = spent.last;
    } else {
      const completed = completedAt(entry);
      // A clock a little ahead must not lose today's work.
      if (completed === null || !inRange(completed, from, addDays(today, 1))) continue;
      date = completed;
      if (measure === 'cycle_time') {
        const started = startedAt(entry);
        if (started === null) {
          neverStarted++;
          continue;
        }
        value = elapsedDays(started, completed);
      } else if (measure === 'lead_time') {
        value = elapsedDays(entry.issue.created_at, completed);
      }
    }
    // A clock ahead of this one must not push a day past the end of the axis.
    const day = date.slice(0, 10) > today ? today : date.slice(0, 10);
    if (day < earliest) earliest = day;
    if (measure === 'throughput') slices = [bucketOf(day, bucket)];
    records.push({
      id: entry.issue.id,
      date: day,
      slices: slices ?? (sliced ? sliced.keys(entry) : []),
      segments: segmented ? segmented.keys(entry) : [],
      value,
    });
  }

  const reduce = (values: readonly number[]) => (unit === 'days' ? percentile(values, 0.5) : sum(values));
  const groups = groupRecords(records);
  const segmentSizes = new Map<string, number>();
  for (const group of groups.values()) {
    for (const [key, values] of group.segments) segmentSizes.set(key, (segmentSizes.get(key) ?? 0) + sum(values));
  }
  const segmentKeys = segmented
    ? sortKeys([...segmentSizes.keys()], segmented, (key) => segmentSizes.get(key) ?? 0)
    : [];

  if (unestimated > 0) notes.push(`${plural(unestimated, 'issue', 'issues')} without an estimate left out.`);
  if (neverStarted > 0) {
    notes.push(`${plural(neverStarted, 'finished issue was', 'finished issues were')} never started and left out.`);
  }
  const all = records.map((record) => record.value);

  if (scatter) {
    const series = segmented && config.segment ? seriesOf(config.segment, segmented, countBy(records)) : [];
    const points = [...records]
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
      .map((record): Point => {
        // An issue with two labels is one dot, in the colour of the first of its series.
        const own = series.find(({ keys }) => keys.some((key) => record.segments.includes(key)));
        return {
          ...record,
          color: own?.color ?? PLAIN_COLOR,
          segment: own?.name ?? null,
          segmentNames: segmented ? record.segments.map(segmented.name) : [],
        };
      });
    // Of issue age the oldest are the largest values, the ones the chart is read for.
    const kept = measure === 'age' ? 'oldest' : 'latest';
    return {
      kind: 'scatter',
      unit: 'days',
      points,
      drawn: kept === 'oldest' ? points.slice(0, SCATTER_MAX) : points.slice(-SCATTER_MAX),
      kept,
      from: from ?? earliest,
      to: today,
      series,
      issues: records.length,
      stats: durationStats(all),
      notes,
    };
  }

  const sliceKeys = sliced
    ? sortKeys([...groups.keys()], sliced, (key) => reduce(groups.get(key)?.values ?? []))
    : records.length === 0
      ? []
      : buckets(from ?? earliest, today, bucket);
  const sliceColors = sliced ? OWN_COLORS[config.slice] : undefined;
  const rows: Row[] = sliceKeys.map((key) => {
    const group = groups.get(key);
    const color = sliceColors?.[key];
    return {
      key,
      ...(color && { color }),
      name: sliced
        ? sliced.name(key)
        : bucket === 'week'
          ? shortDate(key, today)
          : `${shortDate(key, today).split(' ')[0]} ${key.slice(0, 4)}`,
      value: reduce(group?.values ?? []),
      issues: group?.values.length ?? 0,
      cells: segmentKeys.flatMap((segment) => {
        const values = group?.segments.get(segment);
        return values
          ? [
              {
                key: segment,
                name: (segmented as Grouping).name(segment),
                value: reduce(values),
                issues: values.length,
              },
            ]
          : [];
      }),
    };
  });

  if ([config.slice, config.segment].includes('label') && records.length > 0) {
    notes.push('An issue with several labels counts under each.');
  }
  if (measure === 'throughput' && rows.length > 0) {
    // The current week or month would pull the average down, so only the finished ones are in it.
    const past = rows.slice(0, -1);
    if (past.length > 0) {
      const each = sum(past.map((row) => row.issues)) / past.length;
      const over = past.length === 1 ? `the ${bucket} before` : `the ${past.length} ${bucket}s before`;
      notes.push(`${each.toFixed(1)} issues a ${bucket} on average over ${over} this one.`);
    }
    notes.push(`The current ${bucket} isn’t over yet.`);
  }

  return {
    kind: measure === 'throughput' ? 'columns' : 'bars',
    unit,
    rows,
    segments: segmentKeys.map((key) => ({ key, name: (segmented as Grouping).name(key) })),
    series: segmented && config.segment && unit !== 'days' ? seriesOf(config.segment, segmented, segmentSizes) : [],
    issues: records.length,
    total: reduce(all),
    stats: unit === 'days' ? durationStats(all) : null,
    notes,
    records,
  };
}

/** "3.5 days", "5 h", "20 min": a duration as short as it reads. */
export function formatDays(days: number): string {
  if (days === 0) return '0 min';
  if (days < 1 / 24) return `${Math.max(1, Math.round(days * 1440))} min`;
  if (days < 1) return `${Math.round(days * 24)} h`;
  const rounded = days < 10 ? Math.round(days * 10) / 10 : Math.round(days);
  return `${rounded} ${rounded === 1 ? 'day' : 'days'}`;
}

export function formatValue(value: number, unit: Unit): string {
  return unit === 'days' ? formatDays(value) : String(value);
}
