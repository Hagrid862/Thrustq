/**
 * What one chart of the Insights page shows (#711, docs/product/insights.md): a measure, the dimension it is sliced by,
 * the one it is segmented by and the time it covers. It lives in the address next to the filters, so a chart can be
 * reloaded, shared as a link and kept on the dashboard. Pure data and functions.
 */
import { routes } from '../routes';

export const MEASURES = ['count', 'points', 'cycle_time', 'lead_time', 'throughput', 'burnup'] as const;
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
};

export const MEASURE_NAMES: Record<Measure, string> = {
  count: 'Issue count',
  points: 'Estimate points',
  cycle_time: 'Cycle time',
  lead_time: 'Lead time',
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
  throughput: 'Completed in',
  burnup: 'Period',
};

/** Counts are of everything unless asked; what happens over time starts with the last twelve weeks. */
export const defaultRange = (measure: Measure): Range => (measure === 'count' || measure === 'points' ? 'all' : '12w');

/** Throughput is sliced by time and burn-up has its own three lines, so these controls don't apply to them. */
export const hasSlice = (measure: Measure) => measure !== 'throughput' && measure !== 'burnup';
export const hasSegment = (measure: Measure) => measure !== 'burnup';

/** The address parameters of a chart. None of them is a filter parameter (`FILTER_PARAMS`). */
export const INSIGHT_PARAMS = ['measure', 'slice', 'segment', 'range'] as const;

const oneOf = <T extends string>(values: readonly T[], value: string | null | undefined): T | undefined =>
  values.find((each) => each === value);

/** The chart an address names; anything this build doesn't know reads as the default. */
export function parseInsight(params: { get(name: string): string | null }): InsightConfig {
  const measure = oneOf(MEASURES, params.get('measure')) ?? 'count';
  const slice = oneOf(DIMENSIONS, params.get('slice')) ?? 'status';
  const segment = oneOf(DIMENSIONS, params.get('segment')) ?? null;
  const range = oneOf(RANGES, params.get('range')) ?? defaultRange(measure);
  // Segmented by what it is sliced by would colour each bar once: no segments.
  return { measure, slice, segment: hasSlice(measure) && segment === slice ? null : segment, range };
}

/** `base` with the chart written into it; defaults are left out, so the plain page keeps its plain address. */
export function writeInsight(base: URLSearchParams | string, config: InsightConfig): URLSearchParams {
  const params = new URLSearchParams(base);
  for (const name of INSIGHT_PARAMS) params.delete(name);
  if (config.measure !== 'count') params.set('measure', config.measure);
  if (hasSlice(config.measure) && config.slice !== 'status') params.set('slice', config.slice);
  if (hasSegment(config.measure) && config.segment) params.set('segment', config.segment);
  if (config.range !== defaultRange(config.measure)) params.set('range', config.range);
  return params;
}

/** The dashboard is a view of the Insights page, not a route of its own: one page's code serves both. */
export const dashboardHref = (workspace: string) => `${routes.insights(workspace)}?view=dashboard`;

/** "Cycle time by assignee and priority, last 12 weeks": the heading of a chart. */
export function insightTitle({ measure, slice, segment, range }: InsightConfig): string {
  const by = [
    hasSlice(measure) ? DIMENSION_NAMES[slice] : measure === 'throughput' ? 'Time' : null,
    hasSegment(measure) && segment ? DIMENSION_NAMES[segment] : null,
  ].flatMap((name) => (name ? [name.toLowerCase()] : []));
  const what = by.length > 0 ? `${MEASURE_NAMES[measure]} by ${by.join(' and ')}` : MEASURE_NAMES[measure];
  return range === 'all' ? what : `${what}, ${RANGE_NAMES[range].toLowerCase()}`;
}
