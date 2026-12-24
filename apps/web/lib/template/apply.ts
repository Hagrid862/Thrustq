import { addDays, type EstimateScale, isEstimateOnScale, type MutationArgs, type SyncRow } from '@thrustq/shared';
import { assigneeAfterMove, type Draft, type TemplateFields } from '../issue/create-issue';
import { localDay } from '../issue/due-date';
import { personLabel, type Query, selectMoveTargets } from '../store/query';

// What the create form does with an issue template (#703): using one is no mutation of its own, so it works offline. The
// form is filled in, and `issue.create` makes the issue and then each sub-issue under it.

/** The project an issue of the template goes to from a form on `projectId`, or `null` when the person has none. */
export function templateProject(
  query: Query,
  userId: string,
  template: SyncRow<'issue_template'>,
  projectId: string,
): string | null {
  const projects = selectMoveTargets(query, userId, '').flatMap((target) => target.projects);
  const named = projects.find((project) => project.id === template.project_id);
  if (named) return named.id;
  if (template.team_id === null) return projectId;
  if (query.row('project', projectId)?.team_id === template.team_id) return projectId;
  const triage = query.row('team', template.team_id)?.default_project_id;
  const ofTeam = projects.filter((project) => project.team_id === template.team_id);
  return (ofTeam.find((project) => project.id === triage) ?? ofTeam[0])?.id ?? null;
}

/** The estimate scale of the team that owns the project. */
const scaleOf = (query: Query, projectId: string): EstimateScale =>
  query.row('team', query.row('project', projectId)?.team_id ?? '')?.estimate_scale ?? 'none';

/** The estimate, where the scale has it: an issue takes no other. */
const onScale = (scale: EstimateScale, estimate: number | null) =>
  estimate !== null && isEstimateOnScale(scale, estimate) ? estimate : null;

/** The templates the form offers: the ones that lead to a project the person can create in, by name. */
export function selectUsableTemplates(query: Query, userId: string, projectId: string): SyncRow<'issue_template'>[] {
  return [...query.rows('issue_template')]
    .filter((template) => templateProject(query, userId, template, projectId) !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The labels of the list an issue can still take: a template keeps the ID of one deleted since. */
const liveLabels = (query: Query, ids: readonly string[]) =>
  ids.filter((id) => query.row('label', id)?.is_group === false);

/** The due date of an issue made today: the person's own day, as every due date they pick (a schedule counts UTC). */
export const templateDueDate = (days: number, now: number = Date.now()) => addDays(localDay(now), days);

const fieldsOfDraft = (draft: Draft): TemplateFields => ({
  projectId: draft.projectId,
  title: draft.title,
  description: draft.description,
  status: draft.status,
  statusId: draft.statusId ?? null,
  statusPicked: draft.statusPicked,
  priority: draft.priority,
  estimate: draft.estimate,
  assigneeId: draft.assigneeId,
  labelIds: draft.labelIds,
  cycleId: draft.cycleId,
  milestoneId: draft.milestoneId,
  dueDate: draft.dueDate,
  parentId: draft.parentId,
});

/** The draft with the template taken off: what it filled in and the person has not changed since is as it was. */
export function removeTemplate(query: Query, draft: Draft): Draft {
  const { templateId: _id, templateFill: fill, ...rest } = draft;
  if (!fill) return rest;
  const { before, after } = fill;
  const kept = <K extends keyof TemplateFields>(key: K): TemplateFields[K] =>
    JSON.stringify(rest[key]) === JSON.stringify(after[key]) ? before[key] : rest[key];
  const projectId = kept('projectId');
  // A cycle, a milestone and a parent are of the project: they come back with it only.
  const back = projectId === before.projectId;
  // A status of a team is inside its category, and picking either is picking a status: they go back together, or a
  // change of one keeps them all.
  const statusKept =
    rest.status === after.status &&
    (rest.statusId ?? null) === after.statusId &&
    rest.statusPicked === after.statusPicked;
  return {
    ...rest,
    projectId,
    title: kept('title'),
    description: kept('description'),
    status: statusKept ? before.status : rest.status,
    statusId: statusKept ? before.statusId : rest.statusId,
    statusPicked: statusKept ? before.statusPicked : rest.statusPicked,
    priority: kept('priority'),
    estimate: onScale(scaleOf(query, projectId), kept('estimate')),
    assigneeId: assigneeAfterMove(query, projectId, kept('assigneeId')),
    labelIds: kept('labelIds'),
    cycleId: back ? kept('cycleId') : rest.cycleId,
    milestoneId: back ? kept('milestoneId') : rest.milestoneId,
    dueDate: kept('dueDate'),
    parentId: back ? kept('parentId') : rest.parentId,
  };
}

/**
 * The draft with what the template presets, in place of what another template filled in. What it leaves empty keeps
 * what the form had.
 */
export function applyTemplate(query: Query, userId: string, draft: Draft, template: SyncRow<'issue_template'>): Draft {
  const base = removeTemplate(query, draft);
  const projectId = templateProject(query, userId, template, base.projectId) ?? base.projectId;
  const labelIds = liveLabels(query, template.label_ids);
  const scale = scaleOf(query, projectId);
  const sameTeam = query.row('project', projectId)?.team_id === query.row('project', base.projectId)?.team_id;
  const filled: Draft = {
    ...base,
    projectId,
    title: template.title || base.title,
    description: template.description || base.description,
    status: template.status ?? base.status,
    // The create form leaves out a status of another team than the project's.
    statusId: template.status ? (template.status_id ?? null) : base.statusId,
    // Sent even when it is Backlog, so an outsider's issue gets the template's status, not triage (#708).
    statusPicked: template.status ? true : base.statusPicked,
    priority: template.priority ?? base.priority,
    estimate: onScale(scale, template.estimate) ?? onScale(scale, base.estimate),
    // Only someone who can see the project can be given its issue (F6).
    assigneeId:
      assigneeAfterMove(query, projectId, template.assignee_id) ?? assigneeAfterMove(query, projectId, base.assigneeId),
    labelIds: labelIds.length > 0 ? labelIds : base.labelIds,
    cycleId: sameTeam ? base.cycleId : null,
    milestoneId: projectId === base.projectId ? base.milestoneId : null,
    dueDate: template.due_in_days === null ? base.dueDate : templateDueDate(template.due_in_days),
    // A parent is of the project, so another project leaves it behind.
    parentId: projectId === base.projectId ? base.parentId : null,
  };
  return {
    ...filled,
    templateId: template.id,
    templateFill: { before: fieldsOfDraft(base), after: fieldsOfDraft(filled) },
  };
}

/** What picking a template took out of the form without being asked to, to tell the person. Empty when nothing. */
export function templateNote(query: Query, from: Draft, to: Draft): string {
  const name = query.row('project', to.projectId)?.name ?? 'the project';
  const assignee = to.assigneeId === null && from.assigneeId ? query.row('user', from.assigneeId) : undefined;
  return [
    assignee ? `${personLabel(assignee)} was unassigned: they can't see ${name}.` : '',
    from.estimate !== null && to.estimate === null ? `The estimate was removed: ${name} doesn't offer it.` : '',
    from.cycleId && to.cycleId === null ? `The cycle was removed: it belongs to another team than ${name}.` : '',
    from.milestoneId && to.milestoneId === null ? 'The milestone was removed: it is in another project.' : '',
    from.parentId && to.parentId === null ? 'The parent was removed: it is in another project.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The `issue.create` arguments of the template's sub-issues, under the issue the form just made. */
export function templateSubIssues(
  query: Query,
  template: SyncRow<'issue_template'>,
  { id: parentId, projectId }: { id: string; projectId: string },
  newId: () => string,
): MutationArgs<'issue.create'>[] {
  const scale = scaleOf(query, projectId);
  const teamId = query.row('project', projectId)?.team_id;
  return template.sub_issues.map((sub) => {
    const estimate = onScale(scale, sub.estimate);
    const assigneeId = assigneeAfterMove(query, projectId, sub.assignee_id);
    const labelIds = liveLabels(query, sub.label_ids);
    return {
      id: newId(),
      project_id: projectId,
      parent_id: parentId,
      title: sub.title,
      ...(sub.description ? { description: sub.description } : {}),
      ...(sub.status ? { status: sub.status } : {}),
      // A status deleted since, or of another team, is left out: the category stands.
      ...(sub.status && sub.status_id && query.row('team_status', sub.status_id)?.team_id === teamId
        ? { status_id: sub.status_id }
        : {}),
      ...(sub.priority ? { priority: sub.priority } : {}),
      ...(estimate === null ? {} : { estimate }),
      ...(assigneeId ? { assignee_id: assigneeId } : {}),
      ...(labelIds.length > 0 ? { label_ids: labelIds } : {}),
    };
  });
}
