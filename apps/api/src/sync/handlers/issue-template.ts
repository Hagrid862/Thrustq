import { NotFoundException } from '@nestjs/common';
import { ISSUE_TEMPLATE_LIMIT, type IssueTemplateFields, nextRepeatDate, utcDate } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import { isAnyUuid } from '../../database/database.js';
import { type IssueTemplate, issueTemplate, label, project } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { assertProjectNotArchived } from './checks.js';

// `issue_template.create`, `.update` and `.delete` (#703; online). A workspace template is the owners' to change, a
// team template anyone's who sees its team, and one that names a project anyone's who sees that project too. A person
// who can't see a template gets `not_found`, as for one that does not exist.
//
// Lock order: the projects in id order, then the template, the same as the job that makes the issues of a schedule
// (`jobs/recurring-issues.ts`), then the assignees' memberships, and the change writer's counter last.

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
  if (current.teamId === null) await permissions.assertOwner(tx, actor);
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
 * The labels are the workspace's, and each assignee is a current member who can see the project the template names (with
 * none, any current member: the project is chosen when the template is used).
 */
async function assertReferences(context: MutationContext, fields: IssueTemplateFields): Promise<void> {
  const { tx, actor, permissions } = context;
  const presets = [fields, ...fields.sub_issues];
  const labelIds = [...new Set(presets.flatMap((preset) => preset.label_ids))];
  if (labelIds.length > 0) {
    const found = await tx
      .select({ id: label.id })
      .from(label)
      .where(and(eq(label.workspaceId, actor.workspaceId), isAnyUuid(label.id, labelIds)));
    if (found.length !== labelIds.length) throw new NotFoundException();
  }
  const assigneeIds = [...new Set(presets.flatMap((preset) => preset.assignee_id ?? []))].sort();
  if (assigneeIds.length === 0) return;
  const members = await permissions.lockCurrentMembers(tx, actor.workspaceId, assigneeIds);
  let allowed = members.length === assigneeIds.length;
  if (allowed && fields.project_id !== null) {
    for (const userId of assigneeIds) {
      const person = { userId, workspaceId: actor.workspaceId };
      if (!(await permissions.canSeeProject(tx, person, fields.project_id))) allowed = false;
    }
  }
  if (!allowed) throw new MutationRejection('assignee_no_access', "The assignee can't see this project");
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
    priority: fields.priority,
    assigneeId: fields.assignee_id,
    labelIds: fields.label_ids,
    projectId: fields.project_id,
    dueInDays: fields.due_in_days,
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
  if (teamId === null) await permissions.assertOwner(tx, actor);
  else await permissions.assertCanSeeTeam(tx, actor, teamId);
  if (fields.project_id !== null) await assertTemplateProject(context, teamId, fields.project_id);

  const [taken] = await tx.select({ id: issueTemplate.id }).from(issueTemplate).where(eq(issueTemplate.id, id));
  if (taken) throw new MutationRejection('id_conflict', 'This id is already in use');
  const [held] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(issueTemplate)
    .where(eq(issueTemplate.workspaceId, actor.workspaceId));
  if ((held?.count ?? 0) >= ISSUE_TEMPLATE_LIMIT) {
    throw new MutationRejection('validation_failed', `At most ${ISSUE_TEMPLATE_LIMIT} templates`);
  }
  await assertReferences(context, fields);

  const created = await tx
    .insert(issueTemplate)
    .values({
      id,
      workspaceId: actor.workspaceId,
      teamId,
      createdBy: actor.userId,
      ...columnsOf(context, fields, null),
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
  await assertReferences(context, fields);

  const next = columnsOf(context, fields, current);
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
