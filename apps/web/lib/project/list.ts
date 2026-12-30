/**
 * The projects page's rules that need no React (#696): which projects its filters leave and in what order they stand.
 */
import { issuePrioritySchema, type ProjectHealth, type ProjectStatus } from '@thrustq/shared';
import type { ProjectListRow } from '../store';
import { PROJECT_STATUSES } from './overview';

export type ProjectListFilters = {
  /** `''` in each: every value. */
  status: ProjectStatus | '';
  health: ProjectHealth | 'none' | '';
  teamId: string;
  /** A person's id, or `none` for projects without a lead. */
  leadId: string;
  /** Archived projects are left out unless asked for. */
  archived: boolean;
  /** So is the "Triage" each team is made with. */
  triage: boolean;
};

export const NO_FILTERS: ProjectListFilters = {
  status: '',
  health: '',
  teamId: '',
  leadId: '',
  archived: false,
  triage: false,
};

/** Whether something narrows the list. The switches only add to it. */
export const isNarrowed = ({ status, health, teamId, leadId }: ProjectListFilters) =>
  [status, health, teamId, leadId].some((value) => value !== '');

export function filterProjects(rows: readonly ProjectListRow[], filters: ProjectListFilters): ProjectListRow[] {
  return rows.filter(
    ({ project, health, isTriage }) =>
      (filters.triage || !isTriage) &&
      (filters.archived || project.archived_at === null) &&
      (filters.status === '' || project.status === filters.status) &&
      (filters.health === '' || (health ?? 'none') === filters.health) &&
      (filters.teamId === '' || project.team_id === filters.teamId) &&
      (filters.leadId === '' || (project.lead_id ?? 'none') === filters.leadId),
  );
}

export type ProjectSortKey = 'name' | 'team' | 'status' | 'priority' | 'health' | 'lead' | 'target' | 'progress';
export type ProjectSort = { key: ProjectSortKey; descending: boolean };

/** Worst first: what needs a look stands at the top. */
const HEALTH_ORDER: Record<ProjectHealth, number> = { off_track: 0, at_risk: 1, on_track: 2 };

/** What a column sorts by; `null` for a project that has no value there. */
const keys: Record<ProjectSortKey, (row: ProjectListRow) => string | number | null> = {
  name: (row) => row.project.name,
  team: (row) => row.teamName,
  status: (row) => PROJECT_STATUSES.indexOf(row.project.status),
  priority: (row) =>
    row.project.priority === 'none' ? null : issuePrioritySchema.options.indexOf(row.project.priority),
  health: (row) => (row.health ? HEALTH_ORDER[row.health] : null),
  lead: (row) => row.leadName,
  target: (row) => row.project.target_date,
  progress: (row) => (row.total === 0 ? null : row.done / row.total),
};

export const sortKeys = Object.keys(keys) as ProjectSortKey[];

/** A new array in the chosen order. Projects without a value stand last either way; ties go by name. */
export function sortProjects(rows: readonly ProjectListRow[], sort: ProjectSort): ProjectListRow[] {
  const key = keys[sort.key];
  const byName = (a: ProjectListRow, b: ProjectListRow) =>
    a.project.name.localeCompare(b.project.name) || (a.project.id < b.project.id ? -1 : 1);
  return [...rows].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
    const order = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y) : Number(x) - Number(y);
    return order === 0 ? byName(a, b) : sort.descending ? -order : order;
  });
}
