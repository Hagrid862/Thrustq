import { cycleLabel, type SyncRow } from '@thrustq/shared';
import { applicableLabels } from '../issue/label-groups';
import {
  type IssueScope,
  personLabel,
  type Query,
  selectCyclesOf,
  selectLabels,
  selectProjectViewers,
  selectSidebarProjects,
  selectSidebarTeams,
  useQuery,
} from '../store';

/** One row of the panel's Label, Assignee or Project section. */
export type FilterOption = {
  /** What the filter carries: a label, person or project ID. */
  value: string;
  name: string;
};

export type LabelOption = FilterOption & { color: SyncRow<'label'>['color'] };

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
};

/** The projects whose issues a scope shows, and that the person can see. A project's own list is the project. */
function scopeProjects(query: Query, scope: IssueScope, userId: string | undefined): SyncRow<'project'>[] {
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
  return selectSidebarTeams(query, userId).flatMap((team) => selectSidebarProjects(query, team.id, userId));
}

/** The team a scope belongs to: a project's, a team's own, a cycle's. `undefined` for My issues, which spans teams. */
function scopeTeamId(query: Query, scope: IssueScope): string | undefined {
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
export function selectFilterOptions(query: Query, scope: IssueScope, userId: string | undefined): FilterOptions {
  const projects = scopeProjects(query, scope, userId);
  const people = new Map<string, FilterOption>();
  for (const project of projects) {
    for (const user of selectProjectViewers(query, project.id)) {
      people.set(user.id, { value: user.id, name: personLabel(user) });
    }
  }
  const sortedPeople = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  const teamId = scopeTeamId(query, scope);
  return {
    label: applicableLabels(selectLabels(query)).map(({ label, name }) => ({
      value: label.id,
      name,
      color: label.color,
    })),
    assignee: sortedPeople,
    creator: sortedPeople,
    project: projects.map((project) => ({ value: project.id, name: project.name })),
    cycle: teamId
      ? selectCyclesOf(query, teamId)
          .sort((a, b) => b.number - a.number)
          .map((cycle) => ({ value: cycle.id, name: cycleLabel(cycle) }))
      : [],
  };
}

/** The panel's options for a page. */
export function useFilterOptions(scope: IssueScope, userId: string | undefined): FilterOptions {
  const key =
    'projectId' in scope
      ? `p:${scope.projectId}`
      : 'teamId' in scope
        ? `t:${scope.teamId}`
        : 'cycleId' in scope
          ? `c:${scope.cycleId}`
          : 'mine';
  return useQuery(`filter-options:${key}:${userId}`, (query) => selectFilterOptions(query, scope, userId));
}
