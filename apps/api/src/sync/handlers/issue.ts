import { and, eq, or, sql } from 'drizzle-orm';
import { isAnyUuid } from '../../database/database.js';
import {
  activityEventRef,
  assignmentMarker,
  issue,
  issueAlias,
  issueLabel,
  label,
  project,
} from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { writeActivity } from './activity.js';
import { assertProjectNotArchived } from './checks.js';
import { unassignLostAccess } from './lost-access.js';

/** Locks the issue row, then checks visibility (step 3) and `archived` (step 5). Returns the issue as it is now. */
async function lockVisibleIssue({ tx, actor, permissions }: MutationContext, issueId: string) {
  // Lock first, then check: a concurrent move or edit has committed by the time the checks read the row.
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issueId)).for('update');
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  await assertProjectNotArchived(tx, current.projectId);
  return current;
}

/**
 * `issue.create` (data-model.md, "Named mutations"; offline). The server gives the number: the project's counter,
 * taken in this transaction, so numbers are unique and never reused (D4). It is the result, and the pull brings the
 * issue, its first alias and its `issue_created` entry.
 *
 * Order of checks: the project visible (step 3), the parent and the labels in the workspace (step 3), the project not
 * archived (step 5), then `id_conflict`, `assignee_no_access`, `invalid_parent`. A rejection rolls the whole mutation
 * back, the counter too, so a rejected create takes no number.
 *
 * Lock order (data-model.md, "Rules that span tables"): the project's counter row first, `no key update` as in
 * `issue.move`, so creates in one project run one after the other and each reads the number the one before it left;
 * then the parent, the assignee's membership, and the change writer's counter last.
 *
 * Writes `issue_created` only. The first assignee and labels are part of the issue, not changes to it, so there is no
 * `assignee_changed` or `label_added`; an assignee other than the creator gets the "new" marker (D24).
 */
export const issueCreate: MutationHandler<'issue.create'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const { id, project_id: projectId, title } = args;
  // Locks only a row of this workspace; whether the person may see it is checked below.
  await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.workspaceId, actor.workspaceId)))
    .for('no key update');
  await permissions.assertCanSeeProject(tx, actor, projectId);

  const parentId = args.parent_id ?? null;
  // The issue can't be its own parent. It has no row yet, so the parent lookup below would say not found.
  if (parentId === id) throw new MutationRejection('invalid_parent', "An issue can't be its own parent");
  const parent = parentId === null ? null : await lockVisibleParent(context, parentId);
  const labelIds = [...new Set(args.label_ids ?? [])].sort();
  if (labelIds.length > 0) {
    const found = await tx
      .select({ id: label.id })
      .from(label)
      .where(and(eq(label.workspaceId, actor.workspaceId), isAnyUuid(label.id, labelIds)));
    if (found.length !== labelIds.length) throw new MutationRejection('not_found', 'Not found');
  }
  await assertProjectNotArchived(tx, projectId);

  const [taken] = await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, id));
  if (taken) throw new MutationRejection('id_conflict', 'This id is already in use');
  const assigneeId = args.assignee_id ?? null;
  if (assigneeId !== null) await assertAssigneeCanSee(context, assigneeId, projectId);
  if (parent && (parent.projectId !== projectId || parent.parentId !== null)) {
    throw new MutationRejection('invalid_parent', "Can't make this a sub-issue");
  }

  // The counter is not synced data: `updated_at` stays, so the project's row on the wire doesn't change.
  const [counter] = await tx
    .update(project)
    .set({ nextIssueNumber: sql`${project.nextIssueNumber} + 1`, updatedAt: sql`${project.updatedAt}` })
    .where(eq(project.id, projectId))
    .returning({ next: project.nextIssueNumber });
  if (!counter) throw new Error(`Project ${projectId} does not exist`);
  const number = counter.next - 1;

  // No conflict target: the primary key and the number's constraint both count. The check above makes a conflict
  // rare, but a create with the same id in another transaction may commit between the check and this insert.
  const created = await tx
    .insert(issue)
    .values({
      id,
      projectId,
      number,
      title,
      description: args.description ?? '',
      status: args.status ?? 'backlog',
      priority: args.priority ?? 'none',
      assigneeId,
      creatorId: actor.userId,
      parentId,
      dueDate: args.due_date ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: issue.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');

  const [alias] = await tx
    .insert(issueAlias)
    .values({ issueId: id, projectId, number })
    .returning({ id: issueAlias.id });
  const labels =
    labelIds.length === 0
      ? []
      : await tx
          .insert(issueLabel)
          .values(labelIds.map((labelId) => ({ issueId: id, labelId })))
          .returning({ id: issueLabel.id });
  let markerId: string | null = null;
  if (assigneeId !== null) {
    // Assigning yourself leaves no marker that shows (F16).
    const assignedAt = new Date();
    const [marker] = await tx
      .insert(assignmentMarker)
      .values({
        issueId: id,
        userId: assigneeId,
        assignedAt,
        assignmentSeenAt: assigneeId === actor.userId ? assignedAt : null,
      })
      .returning({ id: assignmentMarker.id });
    markerId = marker?.id ?? null;
  }
  const eventId = await writeActivity(context, id, 'issue_created', {});

  await changes.upsert(tx, 'issue', id);
  if (alias) await changes.upsert(tx, 'issue_alias', alias.id);
  if (labels.length > 0) {
    await changes.upsert(
      tx,
      'issue_label',
      labels.map((row) => row.id),
    );
  }
  if (markerId) await changes.upsert(tx, 'assignment_marker', markerId);
  await changes.upsert(tx, 'activity_event', eventId);
  return { number };
};

/** The parent of a new issue, locked `for share` so a move or an edit of it commits first. Not visible is not found. */
async function lockVisibleParent({ tx, actor, permissions }: MutationContext, parentId: string) {
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, parentId)).for('share');
  return permissions.assertCanSeeIssue(tx, actor, parentId);
}

/**
 * `assignee_no_access` (D9) unless the assignee is a current member of the workspace who can see the project. Their
 * membership is locked until the commit, so removing them from the workspace waits for this create and then
 * unassigns the new issue with the rest.
 */
async function assertAssigneeCanSee(
  { tx, actor, permissions }: MutationContext,
  assigneeId: string,
  projectId: string,
) {
  const [member] = await permissions.lockCurrentMembers(tx, actor.workspaceId, [assigneeId]);
  const sees =
    member !== undefined &&
    (await permissions.canSeeProject(tx, { userId: assigneeId, workspaceId: actor.workspaceId }, projectId));
  if (!sees) throw new MutationRejection('assignee_no_access', "The assignee can't see this project");
}

/**
 * `issue.set_title`, last write wins. The reference handler: lock, check in the order of the spec, skip a no-op,
 * write the row and its Activity, then record the changes (the change writer locks the counter last).
 */
export const issueSetTitle: MutationHandler<'issue.set_title'> = async ({ issue_id, title }, context) => {
  const current = await lockVisibleIssue(context, issue_id);
  if (current.title === title) return {};

  await context.tx.update(issue).set({ title }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'title_changed', { from: current.title, to: title });
  await changes.upsert(context.tx, 'issue', issue_id);
  await changes.upsert(context.tx, 'activity_event', eventId);
  return {};
};

/** `issue.set_status`, last write wins (ADR 0002): both changes are in Activity. */
export const issueSetStatus: MutationHandler<'issue.set_status'> = async ({ issue_id, status }, context) => {
  const current = await lockVisibleIssue(context, issue_id);
  if (current.status === status) return {};

  await context.tx.update(issue).set({ status }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'status_changed', { from: current.status, to: status });
  await changes.upsert(context.tx, 'issue', issue_id);
  await changes.upsert(context.tx, 'activity_event', eventId);
  return {};
};

/**
 * `issue.move` (data-model.md, "Named mutations"; online). Needs the issue and the target visible, neither project
 * archived. The issue gets the target's next number and a new alias (the old ones stay), a `moved` entry with its two
 * refs, loses its parent, and its sub-issues lose theirs (a parent is always in the same project). Then D9: an
 * assignee who can't see the target is unassigned. A move into the project it is in is a no-op with its number.
 *
 * Lock order (data-model.md, "Rules that span tables"): the target project's counter row first, then the issue and
 * its sub-issues, then the change writer's counter. The issue and its sub-issues are locked together in id order, the
 * order `unassignLostAccess` takes issues in: removing a member of the project the move leaves locks them too, and a
 * sub-issue can be older than its parent.
 *
 * The target is locked `no key update`, not `update`: the move inserts a `from` ref to the project it leaves, whose
 * foreign key takes `key share` on that row. With `update`, two moves in opposite directions (A to B and B to A) would
 * each hold the other's target and wait for it: a deadlock. `no key update` still serialises the move with every other
 * change that locks the project the same way (removing a member of it, another move into it).
 */
export const issueMove: MutationHandler<'issue.move'> = async ({ issue_id, project_id }, context) => {
  const { tx, actor, permissions } = context;
  // Locks only a row of this workspace; whether the person may see it is checked below, after the issue.
  await tx
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, project_id), eq(project.workspaceId, actor.workspaceId)))
    .for('no key update');
  await tx
    .select({ id: issue.id })
    .from(issue)
    .where(or(eq(issue.id, issue_id), eq(issue.parentId, issue_id)))
    .orderBy(issue.id)
    .for('update');
  const current = await permissions.assertCanSeeIssue(tx, actor, issue_id);
  const target = await permissions.assertCanSeeProject(tx, actor, project_id);
  await assertProjectNotArchived(tx, current.projectId);
  await assertProjectNotArchived(tx, target.id);
  if (current.projectId === target.id) return { number: current.number };

  const number = target.nextIssueNumber;
  // The counter is not synced data: `updated_at` stays, so the project's row on the wire doesn't change.
  await tx
    .update(project)
    .set({ nextIssueNumber: sql`${project.nextIssueNumber} + 1`, updatedAt: sql`${project.updatedAt}` })
    .where(eq(project.id, target.id));

  // Sub-issues stay where they are and lose their parent first: the parent key includes the project.
  const children = await tx
    .update(issue)
    .set({ parentId: null })
    .where(eq(issue.parentId, issue_id))
    .returning({ id: issue.id });
  const childEvents: string[] = [];
  for (const child of children) {
    childEvents.push(await writeActivity(context, child.id, 'parent_changed', { from: issue_id, to: null }));
  }

  await tx.update(issue).set({ projectId: target.id, number, parentId: null }).where(eq(issue.id, issue_id));
  await tx.insert(issueAlias).values({ issueId: issue_id, projectId: target.id, number });
  const movedId = await writeActivity(context, issue_id, 'moved', {});
  await tx.insert(activityEventRef).values([
    { activityEventId: movedId, side: 'from', projectId: current.projectId, number: current.number },
    { activityEventId: movedId, side: 'to', projectId: target.id, number },
  ]);
  const lost = await unassignLostAccess(tx, actor.userId, eq(issue.id, issue_id));

  // The move writes the issue and every row under it (its new alias, Activity and refs included) for the new project.
  await changes.issueMoved(tx, { issueId: issue_id, fromProjectId: current.projectId });
  if (lost.markers.length > 0) await changes.delete(tx, 'assignment_marker', lost.markers);
  if (children.length > 0) {
    await changes.upsert(
      tx,
      'issue',
      children.map((child) => child.id),
    );
    await changes.upsert(tx, 'activity_event', childEvents);
  }
  return { number };
};
