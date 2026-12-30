/**
 * What the initiative screens read from the local copy (#709). The copy holds a project's link to an initiative only
 * for a project the person sees, so every count here (projects, progress, the timeline) is of those alone; the
 * permission rule is checked again, as the sidebar does.
 */
import {
  INITIATIVE_DEPTH_MAX,
  initiativeAncestors,
  initiativeDescendants,
  initiativeParentProblem,
  type SyncRow,
} from '@thrustq/shared';
import {
  canSeeProject,
  personLabel,
  type Query,
  selectMilestonesOf,
  selectProjectHealth,
  selectProjectProgress,
  selectWorkspaceRole,
} from '../store';

type Health = SyncRow<'project_update'>['health'];

export type InitiativeProjectRow = {
  project: SyncRow<'project'>;
  teamName: string;
  health: Health | null;
  done: number;
  total: number;
};

export type InitiativeListRow = {
  initiative: SyncRow<'initiative'>;
  ownerName: string | null;
  health: Health | null;
  projects: number;
  done: number;
  total: number;
  /** How many initiatives it is under (#810): the list indents it by this much. */
  depth: number;
};

export type TimelineProject = { project: SyncRow<'project'>; milestones: SyncRow<'milestone'>[] };

export type TimelineGroup = {
  /** `null` for the projects in no initiative. */
  initiative: SyncRow<'initiative'> | null;
  projects: TimelineProject[];
};

const byName = (a: { name: string; id: string }, b: { name: string; id: string }) =>
  a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);

/** Active first, then what is coming, then what is done. */
const statusOrder = { active: 0, planned: 1, completed: 2 } as const;

function initiativesInOrder(query: Query): SyncRow<'initiative'>[] {
  return [...query.rows('initiative')].sort((a, b) => statusOrder[a.status] - statusOrder[b.status] || byName(a, b));
}

/** The projects of an initiative this person sees, by name. */
function linkedProjects(query: Query, initiativeId: string, userId: string): SyncRow<'project'>[] {
  const role = selectWorkspaceRole(query, userId);
  return query
    .ids('linksByInitiative', initiativeId)
    .flatMap((id) => {
      const link = query.row('initiative_project', id);
      const project = link && query.row('project', link.project_id);
      return project && canSeeProject(query, project, userId, role) ? [project] : [];
    })
    .sort(byName);
}

export function selectInitiativeProjects(query: Query, initiativeId: string, userId: string): InitiativeProjectRow[] {
  return linkedProjects(query, initiativeId, userId).map((project) => ({
    project,
    teamName: query.row('team', project.team_id)?.name ?? '',
    health: selectProjectHealth(query, project.id),
    ...selectProjectProgress(query, project.id),
  }));
}

/** The initiatives a project is in, and the ones it could join: every person sees every initiative. */
export function selectProjectInitiatives(query: Query, projectId: string) {
  const linked = new Set(
    query.ids('linksByProject', projectId).map((id) => query.row('initiative_project', id)?.initiative_id),
  );
  const all = initiativesInOrder(query);
  return {
    joined: all.filter((initiative) => linked.has(initiative.id)),
    others: all.filter((initiative) => !linked.has(initiative.id)),
  };
}

/** An initiative's updates, newest first. */
export function selectInitiativeUpdates(query: Query, initiativeId: string): SyncRow<'initiative_update'>[] {
  return query.ids('updatesByInitiative', initiativeId).flatMap((id) => query.row('initiative_update', id) ?? []);
}

/** An initiative's health: that of its newest update, or `null` while it has none. */
export function selectInitiativeHealth(query: Query, initiativeId: string): Health | null {
  const [newest] = query.ids('updatesByInitiative', initiativeId);
  return (newest ? query.row('initiative_update', newest)?.health : undefined) ?? null;
}

const initiativesById = (query: Query) => new Map(query.rows('initiative').map((row) => [row.id, row]));

/** Every initiative, each sub-initiative (#810) after the one it is part of, with how deep it is. */
function initiativeTree(query: Query): { initiative: SyncRow<'initiative'>; depth: number }[] {
  const all = initiativesInOrder(query);
  const held = initiativesById(query);
  const children = new Map<string | null, SyncRow<'initiative'>[]>();
  for (const row of all) {
    const parent = row.parent_id && held.has(row.parent_id) ? row.parent_id : null;
    const siblings = children.get(parent);
    if (siblings) siblings.push(row);
    else children.set(parent, [row]);
  }
  const tree: { initiative: SyncRow<'initiative'>; depth: number }[] = [];
  const placed = new Set<string>();
  const place = (initiative: SyncRow<'initiative'>, depth: number) => {
    if (placed.has(initiative.id)) return;
    placed.add(initiative.id);
    tree.push({ initiative, depth });
    for (const child of children.get(initiative.id) ?? []) place(child, depth + 1);
  };
  for (const root of children.get(null) ?? []) place(root, 0);
  // A copy between two pulls can hold a loop: what no root reaches is listed all the same.
  for (const row of all) place(row, 0);
  return tree;
}

/** The progress of an initiative: of its projects and those of the ones under it (#810), each project once. */
export function selectInitiativeProgress(query: Query, initiativeId: string, userId: string) {
  const ids = [initiativeId, ...initiativeDescendants(initiativesById(query), initiativeId).flat()];
  const projects = new Set(ids.flatMap((id) => linkedProjects(query, id, userId).map((project) => project.id)));
  let done = 0;
  let total = 0;
  for (const id of projects) {
    const progress = selectProjectProgress(query, id);
    done += progress.done;
    total += progress.total;
  }
  return { projects: projects.size, done, total };
}

function listRow(
  query: Query,
  userId: string,
  { initiative, depth }: { initiative: SyncRow<'initiative'>; depth: number },
): InitiativeListRow {
  const owner = initiative.owner_id ? query.row('user', initiative.owner_id) : undefined;
  return {
    initiative,
    depth,
    ownerName: owner ? personLabel(owner) : null,
    health: selectInitiativeHealth(query, initiative.id),
    ...selectInitiativeProgress(query, initiative.id, userId),
  };
}

export function selectInitiativeList(query: Query, userId: string): InitiativeListRow[] {
  return initiativeTree(query).map((entry) => listRow(query, userId, entry));
}

/** The sub-initiatives of one (#810), in the list's order. */
export function selectSubInitiatives(query: Query, initiativeId: string, userId: string): InitiativeListRow[] {
  return initiativesInOrder(query)
    .filter((initiative) => initiative.parent_id === initiativeId)
    .map((initiative) => listRow(query, userId, { initiative, depth: 0 }));
}

/** The initiatives this one can be part of: not itself or one under it, and not so deep that the levels run out. */
export function selectParentChoices(query: Query, initiativeId: string): SyncRow<'initiative'>[] {
  const held = initiativesById(query);
  return initiativesInOrder(query).filter((row) => initiativeParentProblem(held, initiativeId, row.id) === null);
}

/** Whether an initiative is at the deepest level (#810): it can have no sub-initiative. */
export function selectAtDeepest(query: Query, initiativeId: string): boolean {
  return initiativeAncestors(initiativesById(query), initiativeId).length + 1 >= INITIATIVE_DEPTH_MAX;
}

/**
 * Whether the person follows the initiative (#810): their own choice where they made one, else because they created
 * it, own it or posted an update of it. The same rules the server notifies by.
 */
export function selectInitiativeSubscribed(query: Query, userId: string, initiativeId: string): boolean {
  const own = query
    .rows('page_subscription')
    .find((row) => row.user_id === userId && row.initiative_id === initiativeId);
  if (own) return own.subscribed;
  const initiative = query.row('initiative', initiativeId);
  if (initiative?.creator_id === userId || initiative?.owner_id === userId) return true;
  return selectInitiativeUpdates(query, initiativeId).some((update) => update.author_id === userId);
}

/** The projects the person sees and can add: those not in the initiative yet, archived ones too. */
export function selectAddableProjects(query: Query, initiativeId: string, userId: string): SyncRow<'project'>[] {
  const role = selectWorkspaceRole(query, userId);
  const linked = new Set(linkedProjects(query, initiativeId, userId).map((project) => project.id));
  return query
    .rows('project')
    .filter((project) => !linked.has(project.id) && canSeeProject(query, project, userId, role))
    .sort(byName);
}

const onTimeline = (query: Query, projects: SyncRow<'project'>[]): TimelineProject[] =>
  projects
    .filter((project) => project.archived_at === null)
    .map((project) => ({ project, milestones: selectMilestonesOf(query, project.id) }));

/** An initiative's own timeline: its projects that aren't archived. */
export function selectInitiativeTimeline(query: Query, initiativeId: string, userId: string): TimelineProject[] {
  return onTimeline(query, linkedProjects(query, initiativeId, userId));
}

/**
 * The workspace's timeline: each initiative with its projects, then the projects in none. A group without a project to
 * show is left out; a project in two initiatives is in both.
 */
export function selectTimeline(query: Query, userId: string): TimelineGroup[] {
  const role = selectWorkspaceRole(query, userId);
  const grouped = new Set<string>();
  const groups: TimelineGroup[] = initiativesInOrder(query).map((initiative) => {
    const projects = linkedProjects(query, initiative.id, userId);
    for (const project of projects) grouped.add(project.id);
    return { initiative, projects: onTimeline(query, projects) };
  });
  const rest = query
    .rows('project')
    .filter((project) => !grouped.has(project.id) && canSeeProject(query, project, userId, role))
    .sort(byName);
  groups.push({ initiative: null, projects: onTimeline(query, rest) });
  return groups.filter((group) => group.projects.length > 0);
}
