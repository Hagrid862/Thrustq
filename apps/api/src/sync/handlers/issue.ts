import { and, eq, or, sql } from 'drizzle-orm';
import { activityEvent, activityEventRef, issue, issueAlias, project } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationContext, MutationHandler } from '../mutation.js';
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

/** Writes one Activity entry of an issue and returns its id. */
async function writeActivity(
  { tx, actor }: MutationContext,
  issueId: string,
  kind: typeof activityEvent.$inferInsert.kind,
  data: Record<string, unknown>,
): Promise<string> {
  const [event] = await tx
    .insert(activityEvent)
    .values({ issueId, actorId: actor.userId, kind, data })
    .returning({ id: activityEvent.id });
  if (!event) throw new Error('The activity event was not written');
  return event.id;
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
