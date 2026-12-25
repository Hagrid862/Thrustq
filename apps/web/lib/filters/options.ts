import { cycleLabel, ESTIMATE_SCALE_VALUES, type EstimateScale, type SyncRow } from '@thrustq/shared';
import { statusNames } from '../../components/status-icon';
import { sharedEstimateName } from '../issue/estimate';
import { issueKey } from '../issue/issue-key';
import { applicableLabels } from '../issue/label-groups';
import { projectLabel, sharedProjectNames } from '../project/labels';
import { selectTeamStatuses } from '../status/team-statuses';
import {
  type IssueScope,
  personLabel,
  type Query,
  selectCyclesOf,
  selectIssueGroups,
  selectLabels,
  selectMilestonesOf,
  selectProjectViewers,
  selectSidebarProjects,
  selectVisibleTeams,
  useQuery,
} from '../store';

/** One row of the panel's Label, Assignee or Project section. */
export type FilterOption = {
  /** What the filter carries: a label, person or project ID. */
  value: string;
  name: string;
};

export type LabelOption = FilterOption & { color: SyncRow<'label'>['color'] };

export type StatusOption = FilterOption & Pick<SyncRow<'team_status'>, 'category' | 'color'>;

/** The rows the panel lists besides the fixed Status and Priority ones. */
export type FilterOptions = {
  label: readonly LabelOption[];
  /** The people who can see the scope's projects, by name. No "Unassigned" row: the panel adds it. */
  assignee: readonly FilterOption[];
  /** The same people for the Creator section: whoever can see the scope's projects. No "no creator" row, an issue always has one. */
  creator: readonly FilterOption[];
  /** The projects the scope spans, by name. Fewer than two means the Project section is left out. */
  project: readonly FilterOption[];
  /**
   * The cycles of the scope's team, newest first, by the name a person reads. Empty for a scope that spans teams (My
   * issues): there the section offers "Current", "Upcoming" and "No cycle" only, which mean the same in every team.
   */
  cycle: readonly FilterOption[];
  /** The teams of the scope's projects, by name. Fewer than two means the Team section is left out. */
  team: readonly FilterOption[];
  /** The milestones of the scope's projects, named with their project when the scope spans several. */
  milestone: readonly FilterOption[];
  /** The issues that are the parent of an issue in the scope, as "WEB-1 Title". */
  parent: readonly FilterOption[];
  /**
   * The statuses of the scope's teams, named with their team when there are several. Empty while no team renamed,
   * colored or added one: then they would only repeat the Status section.
   */
  team_status: readonly StatusOption[];
  /** The numbers the estimate scales of the scope's teams offer. Empty while none of them estimates. */
  estimate: readonly FilterOption[];
};

/** Whose issues the panel offers values for: a list's scope, or every issue the person sees (the search page, #706). */
export type FilterScope = IssueScope | { everything: true };

const byOptionName = (a: FilterOption, b: FilterOption) => a.name.localeCompare(b.name);

/** The parents of the scope's issues. It reads every issue of the scope, so the panel asks only while it is open. */
function parentOptions(query: Query, scope: FilterScope, projects: SyncRow<'project'>[]): FilterOption[] {
  const scopes: IssueScope[] = 'everything' in scope ? projects.map((project) => ({ projectId: project.id })) : [scope];
  const parents = new Map<string, FilterOption>();
  for (const one of scopes) {
    for (const group of selectIssueGroups(query, one)) {
      for (const id of group.issueIds) {
        const parentId = query.row('issue', id)?.parent_id;
        if (!parentId || parents.has(parentId)) continue;
        const parent = query.row('issue', parentId);
        const project = parent && query.row('project', parent.project_id);
        if (parent && project) {
          parents.set(parentId, { value: parentId, name: `${issueKey(project.prefix, parent)} ${parent.title}` });
        }
      }
    }
  }
  return [...parents.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Whether the team made any of its statuses its own. */
const ownStatuses = (rows: readonly SyncRow<'team_status'>[]) =>
  rows.some((row) => row.color !== null || row.name !== statusNames[row.category]);

function statusOptions(query: Query, teams: readonly SyncRow<'team'>[]): StatusOption[] {
  const byTeam = teams.map((team) => ({ team, rows: selectTeamStatuses(query, team.id) }));
  if (!byTeam.some(({ rows }) => ownStatuses(rows))) return [];
  return byTeam.flatMap(({ team, rows }) =>
    rows.map(({ id, name, category, color }) => ({
      value: id,
      name: teams.length > 1 ? `${name} · ${team.name}` : name,
      category,
      color,
    })),
  );
}

function estimateOptions(teams: readonly SyncRow<'team'>[]): FilterOption[] {
  const scales = scalesOf(teams);
  const values = [...new Set(scales.flatMap((scale) => ESTIMATE_SCALE_VALUES[scale]))].sort((a, b) => a - b);
  return values.map((value) => ({ value: String(value), name: sharedEstimateName(scales, value) }));
}

/** The projects whose issues a scope shows, and that the person can see. A project's own list is the project. */
function scopeProjects(query: Query, scope: FilterScope, userId: string | undefined): SyncRow<'project'>[] {
  if ('projectId' in scope) {
    const project = query.row('project', scope.projectId);
    return project ? [project] : [];
  }
  if (!userId) return [];
  if ('teamId' in scope) return selectSidebarProjects(query, scope.teamId, userId);
  // A cycle belongs to a team and holds issues of any of its projects.
  if ('cycleId' in scope) {
    const teamId = query.row('cycle', scope.cycleId)?.team_id;
    return teamId ? selectSidebarProjects(query, teamId, userId) : [];
  }
  return selectVisibleTeams(query, userId).flatMap((team) => selectSidebarProjects(query, team.id, userId));
}

/** The teams of some projects, by name. */
const teamsOf = (query: Query, projects: readonly SyncRow<'project'>[]): SyncRow<'team'>[] =>
  [...new Set(projects.map((project) => project.team_id))]
    .flatMap((id) => query.row('team', id) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name));

const scalesOf = (teams: readonly SyncRow<'team'>[]): EstimateScale[] =>
  teams.map((team) => team.estimate_scale ?? 'none');

/** The estimate scales of a scope's teams: what an estimate of the scope is named on. */
export function selectScopeEstimateScales(
  query: Query,
  scope: FilterScope,
  userId: string | undefined,
): EstimateScale[] {
  return scalesOf(teamsOf(query, scopeProjects(query, scope, userId)));
}

/** The team a scope belongs to: a project's, a team's own, a cycle's. `undefined` for My issues, which spans teams. */
function scopeTeamId(query: Query, scope: FilterScope): string | undefined {
  if ('projectId' in scope) return query.row('project', scope.projectId)?.team_id;
  if ('teamId' in scope) return scope.teamId;
  if ('cycleId' in scope) return query.row('cycle', scope.cycleId)?.team_id;
  return undefined;
}

/**
 * What the panel offers for a page's scope (F11, #199): every label of the workspace (labels are workspace-wide), the
 * people who can see the scope's projects, and the projects. Read from the local copy, so it works offline and a label
 * or person that arrives with a pull appears at once.
 */
export function selectFilterOptions(query: Query, scope: FilterScope, userId: string | undefined): FilterOptions {
  const projects = scopeProjects(query, scope, userId);
  const people = new Map<string, FilterOption>();
  for (const project of projects) {
    for (const user of selectProjectViewers(query, project.id)) {
      people.set(user.id, { value: user.id, name: personLabel(user) });
    }
  }
  const sortedPeople = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  const teamId = scopeTeamId(query, scope);
  const teams = teamsOf(query, projects);
  // Every team has a Triage project: two of one name are told apart by their teams.
  const shared = sharedProjectNames(projects);
  const label = (project: SyncRow<'project'>) =>
    projectLabel(project, shared, teams.find((team) => team.id === project.team_id)?.name);
  return {
    team: teams.map((team) => ({ value: team.id, name: team.name })),
    team_status: statusOptions(query, teams),
    estimate: estimateOptions(teams),
    milestone: projects
      .flatMap((project) =>
        selectMilestonesOf(query, project.id).map((milestone) => ({
          value: milestone.id,
          name: projects.length > 1 ? `${milestone.name} · ${label(project)}` : milestone.name,
        })),
      )
      .sort(byOptionName),
    parent: parentOptions(query, scope, projects),
    label: applicableLabels(selectLabels(query)).map(({ label, name }) => ({
      value: label.id,
      name,
      color: label.color,
    })),
    assignee: sortedPeople,
    creator: sortedPeople,
    project: projects.map((project) => ({ value: project.id, name: label(project) })),
    cycle: teamId
      ? selectCyclesOf(query, teamId)
          .sort((a, b) => b.number - a.number)
          .map((cycle) => ({ value: cycle.id, name: cycleLabel(cycle) }))
      : [],
  };
}

/** The panel's options for a page. */
export function useFilterOptions(scope: FilterScope, userId: string | undefined): FilterOptions {
  const key = JSON.stringify(scope);
  return useQuery(`filter-options:${key}:${userId}`, (query) => selectFilterOptions(query, scope, userId));
}
