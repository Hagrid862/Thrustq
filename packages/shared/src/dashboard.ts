// Dashboards of the Insights page (#777, docs/product/insights.md): a named list of charts, personal or shared with a
// team. A chart is the query of its address (measure, slice, filters): names and IDs, never a number or a title.
import { z } from 'zod';
import { isStorableText } from './text.js';

/** As many charts as one dashboard holds. */
export const DASHBOARD_MAX_CHARTS = 12;
export const DASHBOARD_CHART_MAX_LENGTH = 4_000;

/** One chart. Empty is the plain page's chart: the count by status. */
export const dashboardChartSchema = z
  .string()
  .max(DASHBOARD_CHART_MAX_LENGTH)
  .refine(isStorableText, 'Must be Unicode text without U+0000');

/** The charts of a dashboard in their order, each once. */
export const dashboardChartsSchema = z
  .array(dashboardChartSchema)
  .max(DASHBOARD_MAX_CHARTS)
  .refine((charts) => new Set(charts).size === charts.length, { message: 'Charts must be unique' });
