/**
 * The sort and filters of the projects page, remembered per browser and workspace (#775). Blocked or full storage reads
 * as the defaults and writes nothing.
 */

import { NO_FILTERS, type ProjectListFilters, type ProjectSort, sortKeys } from './list';
import { PROJECT_HEALTHS, PROJECT_STATUSES } from './overview';

export type ProjectsView = { filters: ProjectListFilters; sort: ProjectSort };

export const DEFAULT_PROJECTS_VIEW: ProjectsView = { filters: NO_FILTERS, sort: { key: 'name', descending: false } };

const keyOf = (workspaceId: string) => `thrustq:projects-view:${workspaceId}`;

const oneOf = <T extends string>(values: readonly T[], value: unknown, otherwise: T): T =>
  values.find((entry) => entry === value) ?? otherwise;
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Each value on its own: what an older build or a person left that isn't one of them reads as the default. */
export function parseProjectsView(stored: string | null): ProjectsView {
  let value: { filters?: Record<string, unknown>; sort?: Record<string, unknown> } | null = null;
  try {
    value = JSON.parse(stored ?? 'null');
  } catch {
    return DEFAULT_PROJECTS_VIEW;
  }
  const filters = value?.filters ?? {};
  return {
    filters: {
      status: oneOf<ProjectListFilters['status']>(['', ...PROJECT_STATUSES], filters.status, ''),
      health: oneOf<ProjectListFilters['health']>(['', 'none', ...PROJECT_HEALTHS], filters.health, ''),
      teamId: text(filters.teamId),
      leadId: text(filters.leadId),
      archived: filters.archived === true,
      triage: filters.triage === true,
    },
    sort: {
      key: oneOf(sortKeys, value?.sort?.key, 'name'),
      descending: value?.sort?.descending === true,
    },
  };
}

export function readProjectsView(workspaceId: string): ProjectsView {
  try {
    return parseProjectsView(window.localStorage.getItem(keyOf(workspaceId)));
  } catch {
    return DEFAULT_PROJECTS_VIEW;
  }
}

export function writeProjectsView(workspaceId: string, view: ProjectsView): void {
  try {
    window.localStorage.setItem(keyOf(workspaceId), JSON.stringify(view));
  } catch {
    // Private mode or blocked storage: the choice lasts while the page is open.
  }
}
