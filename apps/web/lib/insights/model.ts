/**
 * What one chart of the Insights page shows (#711, docs/product/insights.md): a measure, the dimension it is sliced by,
 * the one it is segmented by and the time it covers. It lives in the address next to the filters, so a chart can be
 * reloaded, shared as a link and kept on the dashboard. Pure data and functions.
 */
import { type IssueStatus, isClosedStatus, issueStatusSchema } from '@thrustq/shared';
import { statusNames } from '../../components/status-icon';
import { routes } from '../routes';

export const MEASURES = [
  'count',
  'points',
  'cycle_time',
  'lead_time',
  'age',
  'status_time',
  'throughput',
  'burnup',
] as const;
export type Measure = (typeof MEASURES)[number];

export const DIMENSIONS = [
  'status',
  'priority',
  'assignee',
  'creator',
  'label',
  'project',
  'team',
  'cycle',
  'milestone',
  'estimate',
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export const RANGES = ['4w', '12w', '6m', '12m', 'all'] as const;
export type Range = (typeof RANGES)[number];

export type InsightConfig = {
  measure: Measure;
  slice: Dimension;
  /** `null` for no segments. */
  segment: Dimension | null;
  range: Range;
  /** The status time in status is about; other measures don't use it. */
  status: IssueStatus;
  /** One dot per issue over time instead of bars: only for the measures in days (`hasScatter`). */
  scatter: boolean;
};

/** The statuses an issue can wait in. Time in a closed status is only the time since it was closed. */
export const WAITING_STATUSES = issueStatusSchema.options.filter((status) => !isClosedStatus(status));
const DEFAULT_STATUS: IssueStatus = 'in_progress';

export const MEASURE_NAMES: Record<Measure, string> = {
  count: 'Issue count',
  points: 'Estimate points',
  cycle_time: 'Cycle time',
  lead_time: 'Lead time',
  age: 'Issue age',
  status_time: 'Time in status',
  throughput: 'Throughput',
  burnup: 'Burn-up',
};

export const DIMENSION_NAMES: Record<Dimension, string> = {
  status: 'Status',
  priority: 'Priority',
  assignee: 'Assignee',
  creator: 'Creator',
  label: 'Label',
  project: 'Project',
  team: 'Team',
  cycle: 'Cycle',
  milestone: 'Milestone',
  estimate: 'Estimate',
};

export const RANGE_NAMES: Record<Range, string> = {
  '4w': 'Last 4 weeks',
  '12w': 'Last 12 weeks',
  '6m': 'Last 6 months',
  '12m': 'Last 12 months',
  all: 'All time',
};

/** Which date the range is about, per measure: the label of the control. */
export const RANGE_LABELS: Record<Measure, string> = {
  count: 'Created in',
  points: 'Created in',
  cycle_time: 'Completed in',
  lead_time: 'Completed in',
  age: 'Created in',
  status_time: 'In it during',
  throughput: 'Completed in',
  burnup: 'Period',
};

/** Counts are of everything unless asked; what happens over time starts with the last twelve weeks. */
export const defaultRange = (measure: Measure): Range =>
  measure === 'count' || measure === 'points' || measure === 'age' ? 'all' : '12w';

/** Throughput is sliced by time and burn-up has its own three lines, so these controls don't apply to them. */
export const hasSlice = (measure: Measure) => measure !== 'throughput' && measure !== 'burnup';
export const hasSegment = (measure: Measure) => measure !== 'burnup';
/** The measures that are a number of days per issue, so every issue can be a dot. */
export const hasScatter = (measure: Measure) =>
  measure === 'cycle_time' || measure === 'lead_time' || measure === 'age' || measure === 'status_time';
/** Whether the chart has a slice: a scatter plot has the date in its place. */
export const isSliced = ({ measure, scatter }: InsightConfig) => hasSlice(measure) && !scatter;

/** The address parameters of a chart. None of them is a filter parameter (`FILTER_PARAMS`). */
export const INSIGHT_PARAMS = ['measure', 'slice', 'segment', 'range', 'in', 'chart'] as const;

const oneOf = <T extends string>(values: readonly T[], value: string | null | undefined): T | undefined =>
  values.find((each) => each === value);

/** The chart an address names; anything this build doesn't know reads as the default. */
export function parseInsight(params: { get(name: string): string | null }): InsightConfig {
  const measure = oneOf(MEASURES, params.get('measure')) ?? 'count';
  const slice = oneOf(DIMENSIONS, params.get('slice')) ?? 'status';
  const segment = oneOf(DIMENSIONS, params.get('segment')) ?? null;
  const range = oneOf(RANGES, params.get('range')) ?? defaultRange(measure);
  const status = oneOf(WAITING_STATUSES, params.get('in')) ?? DEFAULT_STATUS;
  const scatter = hasScatter(measure) && params.get('chart') === 'scatter';
  // Segmented by what it is sliced by would colour each bar once: no segments.
  const same = hasSlice(measure) && !scatter && segment === slice;
  return { measure, slice, segment: same ? null : segment, range, status, scatter };
}

/** `base` with the chart written into it; defaults are left out, so the plain page keeps its plain address. */
export function writeInsight(base: URLSearchParams | string, config: InsightConfig): URLSearchParams {
  const params = new URLSearchParams(base);
  for (const name of INSIGHT_PARAMS) params.delete(name);
  if (config.measure !== 'count') params.set('measure', config.measure);
  if (isSliced(config) && config.slice !== 'status') params.set('slice', config.slice);
  if (hasSegment(config.measure) && config.segment) params.set('segment', config.segment);
  if (config.range !== defaultRange(config.measure)) params.set('range', config.range);
  if (config.measure === 'status_time' && config.status !== DEFAULT_STATUS) params.set('in', config.status);
  if (config.scatter && hasScatter(config.measure)) params.set('chart', 'scatter');
  return params;
}

/** The dashboard is a view of the Insights page, not a route of its own: one page's code serves both. */
export const dashboardHref = (workspace: string) => `${routes.insights(workspace)}?view=dashboard`;

/** "Cycle time by assignee and priority, last 12 weeks": the heading of a chart. */
export function insightTitle(config: InsightConfig): string {
  const { measure, slice, segment, range, status } = config;
  const name = measure === 'status_time' ? `Time in ${statusNames[status]}` : MEASURE_NAMES[measure];
  const by = [
    isSliced(config) ? DIMENSION_NAMES[slice] : measure === 'throughput' ? 'Time' : null,
    hasSegment(measure) && segment ? DIMENSION_NAMES[segment] : null,
  ].flatMap((dimension) => (dimension ? [dimension.toLowerCase()] : []));
  const grouped = by.length > 0 ? `${name} by ${by.join(' and ')}` : name;
  const what = config.scatter ? `${grouped}, scatter plot` : grouped;
  return range === 'all' ? what : `${what}, ${RANGE_NAMES[range].toLowerCase()}`;
}
