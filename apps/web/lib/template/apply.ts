import { type MutationArgs, type SyncRow, utcDate } from '@thrustq/shared';
import { assigneeAfterMove, type Draft } from '../issue/create-issue';
import { type Query, selectMoveTargets } from '../store/query';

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

/** The templates the form offers: the ones that lead to a project the person can create in, by name. */
export function selectUsableTemplates(query: Query, userId: string, projectId: string): SyncRow<'issue_template'>[] {
  return [...query.rows('issue_template')]
    .filter((template) => templateProject(query, userId, template, projectId) !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The labels of the list an issue can still take: a template keeps the ID of one deleted since. */
const liveLabels = (query: Query, ids: readonly string[]) =>
  ids.filter((id) => query.row('label', id)?.is_group === false);

/** The due date of an issue made today: the day in UTC, as the job of a schedule counts it. */
export const templateDueDate = (days: number, now: number = Date.now()) => utcDate(new Date(now + days * 86_400_000));

/** The draft with what the template presets. What it leaves empty keeps what the form had. */
export function applyTemplate(query: Query, userId: string, draft: Draft, template: SyncRow<'issue_template'>): Draft {
  const projectId = templateProject(query, userId, template, draft.projectId) ?? draft.projectId;
  const labelIds = liveLabels(query, template.label_ids);
  const sameTeam = query.row('project', projectId)?.team_id === query.row('project', draft.projectId)?.team_id;
  return {
    ...draft,
    templateId: template.id,
    projectId,
    title: template.title || draft.title,
    description: template.description || draft.description,
    status: template.status ?? draft.status,
    priority: template.priority ?? draft.priority,
    // Only someone who can see the project can be given its issue (F6).
    assigneeId: assigneeAfterMove(query, projectId, template.assignee_id ?? draft.assigneeId),
    labelIds: labelIds.length > 0 ? labelIds : draft.labelIds,
    cycleId: sameTeam ? draft.cycleId : null,
    dueDate: template.due_in_days === null ? draft.dueDate : templateDueDate(template.due_in_days),
    // A parent is of the project, so another project leaves it behind.
    parentId: projectId === draft.projectId ? draft.parentId : null,
  };
}

/** The `issue.create` arguments of the template's sub-issues, under the issue the form just made. */
export function templateSubIssues(
  query: Query,
  template: SyncRow<'issue_template'>,
  { id: parentId, projectId }: { id: string; projectId: string },
  newId: () => string,
): MutationArgs<'issue.create'>[] {
  return template.sub_issues.map((sub) => {
    const assigneeId = assigneeAfterMove(query, projectId, sub.assignee_id);
    const labelIds = liveLabels(query, sub.label_ids);
    return {
      id: newId(),
      project_id: projectId,
      parent_id: parentId,
      title: sub.title,
      ...(sub.description ? { description: sub.description } : {}),
      ...(sub.status ? { status: sub.status } : {}),
      ...(sub.priority ? { priority: sub.priority } : {}),
      ...(assigneeId ? { assignee_id: assigneeId } : {}),
      ...(labelIds.length > 0 ? { label_ids: labelIds } : {}),
    };
  });
}
