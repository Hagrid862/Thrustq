import { NotFoundException } from '@nestjs/common';
import {
  ISSUE_TEMPLATE_LIMIT,
  type IssueStatus,
  type IssueTemplateFields,
  nextRepeatDate,
  utcDate,
  workflowStatusSchema,
} from '@thrustq/shared';
import { and, arrayContains, eq, or, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { type IssueTemplate, issueTemplate, label, project, teamStatus } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { assertProjectNotArchived } from './checks.js';
import { lockNewLabels, oneOfEachGroup } from './issue.js';

// `issue_template.create`, `.update` and `.delete` (#703; online). A workspace template is the owners' and admins' to change, a
// team template anyone's who sees its team, and one that names a project anyone's who sees that project too. A person
// who can't see a template gets `not_found`, as for one that does not exist.
//
// Lock order: the projects in id order, then the template, the same as the job that makes the issues of a schedule
// (`jobs/recurring-issues.ts`), then the labels and their groups, the assignees' memberships, and the change writer's
// counter last. `label.merge` and `label.delete` take the templates that have the label before the label itself.

/** Locks the rows of this workspace's projects among `ids`, in id order. Visibility is checked after. */
async function lockProjects({ tx, actor }: MutationContext, ids: readonly (string | null)[]) {
  for (const id of [...new Set(ids.filter((value): value is string => value !== null))].sort()) {
    await tx
      .select({ id: project.id })
      .from(project)
      .where(and(eq(project.id, id), eq(project.workspaceId, actor.workspaceId)))
      .for('no key update');
  }
}

/** Step 3: the person sees where the template is. */
async function assertSees(
  { tx, actor, permissions }: MutationContext,
  { teamId, projectId }: Pick<IssueTemplate, 'teamId' | 'projectId'>,
): Promise<void> {
  if (teamId !== null) await permissions.assertCanSeeTeam(tx, actor, teamId);
  if (projectId !== null) await permissions.assertCanSeeProject(tx, actor, projectId);
}

/** The template, locked and visible to the person, who may change it. `alsoLock` is the project an update names. */
async function lockTemplate(context: MutationContext, templateId: string, alsoLock: string | null = null) {
  const { tx, actor, permissions } = context;
  const ofThisWorkspace = and(eq(issueTemplate.id, templateId), eq(issueTemplate.workspaceId, actor.workspaceId));
  const [found] = await tx.select({ projectId: issueTemplate.projectId }).from(issueTemplate).where(ofThisWorkspace);
  if (!found) throw new NotFoundException();
  await lockProjects(context, [found.projectId, alsoLock]);
  const [current] = await tx.select().from(issueTemplate).where(ofThisWorkspace).for('update');
  if (!current) throw new NotFoundException();
  await assertSees(context, current);
  if (current.teamId === null) {
    // A guest never gets a workspace template, so for them it does not exist.
    if ((await permissions.assertMember(tx, actor)).role === 'guest') throw new NotFoundException();
    await permissions.assertAdmin(tx, actor);
  }
  return current;
}

/** The project a template names is one of its team that the person sees and that is not archived. */
async function assertTemplateProject(
  { tx, actor, permissions }: MutationContext,
  teamId: string | null,
  projectId: string,
): Promise<void> {
  const named = await permissions.assertCanSeeProject(tx, actor, projectId);
  if (named.teamId !== teamId) throw new NotFoundException();
  await assertProjectNotArchived(tx, projectId);
}

/**
 * The labels as they are stored: the workspace's, without the groups and the ones deleted since they were picked, one of
 * each group, as `issue.create` puts them on an issue. A label the workspace never had is `not_found`.
 *
 * Each assignee is a current member who can see the project the template names (with none, any current member: the
 * project is chosen when the template is used).
 */
async function checkedReferences(context: MutationContext, fields: IssueTemplateFields): Promise<IssueTemplateFields> {
  const { tx, actor, permissions } = context;
  const presets = [fields, ...fields.sub_issues];
  const labels = await lockNewLabels(
    context,
    presets.flatMap((preset) => preset.label_ids),
  );
  const byId = new Map(labels.map((found) => [found.id, found]));
  const kept = (ids: readonly string[]) => oneOfEachGroup(ids.flatMap((id) => byId.get(id) ?? []));
  const stored = {
    ...fields,
    label_ids: kept(fields.label_ids),
    sub_issues: fields.sub_issues.map((sub) => ({ ...sub, label_ids: kept(sub.label_ids) })),
  };

  const assigneeIds = [...new Set(presets.flatMap((preset) => preset.assignee_id ?? []))].sort();
  if (assigneeIds.length === 0) return stored;
  const members = await permissions.lockCurrentMembers(tx, actor.workspaceId, assigneeIds);
  let allowed = members.length === assigneeIds.length;
  if (allowed && fields.project_id !== null) {
    for (const userId of assigneeIds) {
      const person = { userId, workspaceId: actor.workspaceId };
      if (!(await permissions.canSeeProject(tx, person, fields.project_id))) allowed = false;
    }
  }
  if (!allowed) throw new MutationRejection('assignee_no_access', "The assignee can't see this project");
  return stored;
}

/**
 * The columns of what a person edits. An unchanged schedule keeps its next date, so saving a template on the day of an
 * issue doesn't move it; a new one starts today at the earliest, and never on a day that already has its issue.
 */
function columnsOf(context: MutationContext, fields: IssueTemplateFields, current: IssueTemplate | null) {
  const { repeat } = fields;
  const unchanged =
    repeat !== null &&
    current?.repeatUnit === repeat.unit &&
    current.repeatEvery === repeat.every &&
    current.repeatFrom === repeat.from;
  return {
    name: fields.name,
    title: fields.title,
    description: fields.description,
    status: fields.status,
    statusId: fields.status_id ?? null,
    priority: fields.priority,
    assigneeId: fields.assignee_id,
    labelIds: fields.label_ids,
    projectId: fields.project_id,
    dueInDays: fields.due_in_days,
    estimate: fields.estimate,
    subIssues: fields.sub_issues,
    repeatUnit: repeat?.unit ?? null,
    repeatEvery: repeat?.every ?? null,
    repeatFrom: repeat?.from ?? null,
    repeatNext:
      repeat === null
        ? null
        : unchanged
          ? current.repeatNext
          : nextRepeatDate(repeat, utcDate(context.now), current?.repeatLast ?? null),
    // Who saved the schedule last makes its issues.
    repeatBy: repeat === null ? null : context.actor.userId,
  };
}

/** A value with its object keys in order: `jsonb` doesn't keep the order a sub-issue was sent in. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

export const issueTemplateCreate: MutationHandler<'issue_template.create'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const { id, team_id: teamId, ...fields } = args;
  await lockProjects(context, [fields.project_id]);
  if (teamId === null) await permissions.assertAdmin(tx, actor);
  else await permissions.assertCanSeeTeam(tx, actor, teamId);
  if (fields.project_id !== null) await assertTemplateProject(context, teamId, fields.project_id);

  const [taken] = await tx.select({ id: issueTemplate.id }).from(issueTemplate).where(eq(issueTemplate.id, id));
  if (taken) throw new MutationRejection('id_conflict', 'This id is already in use');
  // Held until the commit, so two creates at once can't both pass the limit.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`issue-templates:${actor.workspaceId}`}, 0))`);
  const [held] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(issueTemplate)
    .where(eq(issueTemplate.workspaceId, actor.workspaceId));
  if ((held?.count ?? 0) >= ISSUE_TEMPLATE_LIMIT) {
    throw new MutationRejection('validation_failed', `At most ${ISSUE_TEMPLATE_LIMIT} templates`);
  }
  const stored = await checkedStatuses(context, teamId, await checkedReferences(context, fields), null);

  const created = await tx
    .insert(issueTemplate)
    .values({
      id,
      workspaceId: actor.workspaceId,
      teamId,
      createdBy: actor.userId,
      ...columnsOf(context, stored, null),
    })
    .onConflictDoNothing()
    .returning({ id: issueTemplate.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await changes.upsert(tx, 'issue_template', id);
  return {};
};

/** `issue_template.update`. Values the template already has are a no-op that writes no change. */
export const issueTemplateUpdate: MutationHandler<'issue_template.update'> = async (args, context) => {
  const { tx } = context;
  const { template_id: templateId, ...fields } = args;
  const current = await lockTemplate(context, templateId, fields.project_id);
  if (fields.project_id !== null) {
    // A workspace template names no project; the schema of `create` says so, an update only knows it here.
    if (current.teamId === null) {
      throw new MutationRejection('validation_failed', 'A workspace template names no project', {
        issues: [{ path: ['project_id'], message: 'Only a team template names a project' }],
      });
    }
    await assertTemplateProject(context, current.teamId, fields.project_id);
  }
  const stored = await checkedStatuses(context, current.teamId, await checkedReferences(context, fields), current);
  const next = columnsOf(context, stored, current);
  const same = Object.entries(next).every(
    ([key, value]) => canonical(current[key as keyof IssueTemplate]) === canonical(value),
  );
  if (same) return {};

  await tx.update(issueTemplate).set(next).where(eq(issueTemplate.id, current.id));
  await changes.upsert(tx, 'issue_template', current.id);
  return {};
};

export const issueTemplateDelete: MutationHandler<'issue_template.delete'> = async ({ template_id }, context) => {
  const { tx } = context;
  const current = await lockTemplate(context, template_id);
  const removed = await tx.delete(issueTemplate).where(eq(issueTemplate.id, current.id)).returning();
  await changes.delete(tx, 'issue_template', removed);
  return {};
};

/**
 * The team's templates, locked in id order: `team_status.delete` takes them before the status, the order
 * `issue_template.*` takes the two in.
 */
export async function lockTeamTemplates(tx: Transaction, teamId: string): Promise<IssueTemplate[]> {
  return tx
    .select()
    .from(issueTemplate)
    .where(eq(issueTemplate.teamId, teamId))
    .orderBy(issueTemplate.id)
    .for('update');
}

/**
 * The status is going: the templates that preset it, on the issue or on a sub-issue, get `into`, a status of the same
 * category. Returns the ids of the ones it changed, for the change log.
 */
export async function moveTemplateStatus(
  tx: Transaction,
  templates: readonly IssueTemplate[],
  statusId: string,
  into: string,
): Promise<string[]> {
  const changed: string[] = [];
  for (const template of templates) {
    const ofSubIssue = template.subIssues.some((sub) => sub.status_id === statusId);
    if (template.statusId !== statusId && !ofSubIssue) continue;
    await tx
      .update(issueTemplate)
      .set({
        statusId: template.statusId === statusId ? into : template.statusId,
        subIssues: template.subIssues.map((sub) => (sub.status_id === statusId ? { ...sub, status_id: into } : sub)),
      })
      .where(eq(issueTemplate.id, template.id));
    changed.push(template.id);
  }
  return changed;
}

/** A preset of a status as it is stored: the category, and the team's status inside it when one is named. */
type StatusPreset = { status: IssueStatus | null; status_id?: string | null | undefined };

/**
 * The statuses of a template and its sub-issues as they are stored (#775). A status of the team wins over the category;
 * one the team doesn't have (any more), and any on a template of the workspace, leaves the category alone. A client from
 * before team statuses leaves the key out: the status the template has stays while the category is the same.
 */
async function checkedStatuses(
  { tx }: MutationContext,
  teamId: string | null,
  fields: IssueTemplateFields,
  current: IssueTemplate | null,
): Promise<IssueTemplateFields> {
  const statuses =
    teamId === null
      ? []
      : await tx
          .select({ id: teamStatus.id, category: teamStatus.category })
          .from(teamStatus)
          .where(eq(teamStatus.teamId, teamId))
          .orderBy(teamStatus.id)
          .for('key share');
  // A template presets work: the team's `triage` and `duplicate` statuses are not among them (#708).
  const byId = new Map(
    statuses.flatMap((row) => {
      const category = workflowStatusSchema.safeParse(row.category).data;
      return category ? [[row.id, category] as const] : [];
    }),
  );
  const resolved = <T extends StatusPreset>(preset: T, prior: string | null | undefined): T => {
    const wanted = preset.status_id === undefined ? prior : preset.status_id;
    const category = wanted ? byId.get(wanted) : undefined;
    // Named by this client: its category wins. Kept for an older one: only while it names the same category.
    if (wanted && category && (preset.status_id !== undefined || category === preset.status)) {
      return { ...preset, status: category, status_id: wanted };
    }
    // No key, as a sub-issue was stored before statuses: the row then reads as it did.
    const { status_id: _, ...plain } = preset;
    return plain as T;
  };
  const before = current?.subIssues ?? [];
  // A client that names no status may have removed or moved sub-issues: each is found by its title, so that none takes
  // a neighbour's status. A renamed one is found by its place, while the list is as long as it was.
  const priorOf = (title: string, index: number) => {
    const inPlace = before[index];
    if (inPlace?.title === title) return inPlace.status_id;
    const named = before.find((sub) => sub.title === title);
    if (named) return named.status_id;
    const renamed =
      before.length === fields.sub_issues.length && !fields.sub_issues.some((s) => s.title === inPlace?.title);
    return renamed ? inPlace?.status_id : undefined;
  };
  return {
    ...resolved(fields, current?.statusId),
    sub_issues: fields.sub_issues.map((sub, index) => resolved(sub, priorOf(sub.title, index))),
  };
}

/** The templates of the workspace that preset the label, on the issue or on a sub-issue. */
const withLabel = (workspaceId: string, labelId: string) =>
  and(
    eq(issueTemplate.workspaceId, workspaceId),
    or(
      arrayContains(issueTemplate.labelIds, [labelId]),
      sql`${issueTemplate.subIssues} @> ${JSON.stringify([{ label_ids: [labelId] }])}::jsonb`,
    ),
  );

/** Locks the templates that preset the label, in id order, before the label itself: see the lock order above. */
export async function lockTemplatesWith({ tx, actor }: MutationContext, labelId: string): Promise<void> {
  await tx
    .select({ id: issueTemplate.id })
    .from(issueTemplate)
    .where(withLabel(actor.workspaceId, labelId))
    .orderBy(issueTemplate.id)
    .for('update');
}

/**
 * The label is going: the templates that preset it get `into` instead, or nothing. One that has `into` already, or
 * another label of its group, keeps what it has, as an issue does in a merge.
 */
export async function replaceTemplateLabel(
  { tx, actor }: MutationContext,
  labelId: string,
  into: { id: string; parentId: string | null } | null,
): Promise<void> {
  // Locked here too: one that took the label after `lockTemplatesWith` must not change between this read and the write.
  const held = await tx
    .select()
    .from(issueTemplate)
    .where(withLabel(actor.workspaceId, labelId))
    .orderBy(issueTemplate.id)
    .for('update');
  if (held.length === 0) return;
  const slot = new Set<string>();
  if (into) {
    slot.add(into.id);
    if (into.parentId) {
      const siblings = await tx.select({ id: label.id }).from(label).where(eq(label.parentId, into.parentId));
      for (const sibling of siblings) slot.add(sibling.id);
    }
  }
  const replaced = (ids: readonly string[]) => {
    if (!ids.includes(labelId)) return [...ids];
    const rest = ids.filter((id) => id !== labelId);
    return into && !rest.some((id) => slot.has(id)) ? [...rest, into.id].sort() : rest;
  };
  for (const template of held) {
    await tx
      .update(issueTemplate)
      .set({
        labelIds: replaced(template.labelIds),
        subIssues: template.subIssues.map((sub) => ({ ...sub, label_ids: replaced(sub.label_ids) })),
      })
      .where(eq(issueTemplate.id, template.id));
  }
  await changes.upsert(
    tx,
    'issue_template',
    held.map((template) => template.id),
  );
}
