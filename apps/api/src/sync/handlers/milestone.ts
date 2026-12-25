import { NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { isAnyUuid } from '../../database/database.js';
import { activityEvent, issue, milestone, writeTime } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { assertProjectNotArchived, lockVisibleProject } from './checks.js';

// `milestone.create`, `milestone.update` and `milestone.delete` (online): anyone who can see the project. The project
// row is locked first, so they can't run beside an archive or a change that takes access away.

/**
 * The milestone, with its project locked and checked, and then its own row locked `for update`: `issue.set_milestone`
 * holds it `for share`, so an issue can't join a milestone while it is being deleted. `not_found` for one that does not
 * exist, or of a project the person can't see; then `archived`.
 */
async function lockMilestone(context: MutationContext, milestoneId: string) {
  const { tx, actor } = context;
  const ofThisWorkspace = and(eq(milestone.id, milestoneId), eq(milestone.workspaceId, actor.workspaceId));
  const [found] = await tx.select({ projectId: milestone.projectId }).from(milestone).where(ofThisWorkspace);
  if (!found) throw new NotFoundException();
  await lockVisibleProject(context, found.projectId);
  await assertProjectNotArchived(tx, found.projectId);
  // Read again: it may have been deleted while this waited for the project.
  const [current] = await tx.select().from(milestone).where(ofThisWorkspace).for('update');
  if (!current) throw new NotFoundException();
  return current;
}

export const milestoneCreate: MutationHandler<'milestone.create'> = async (args, context) => {
  const { tx, actor } = context;
  await lockVisibleProject(context, args.project_id);
  await assertProjectNotArchived(tx, args.project_id);
  const created = await tx
    .insert(milestone)
    .values({
      id: args.id,
      workspaceId: actor.workspaceId,
      projectId: args.project_id,
      name: args.name,
      description: args.description ?? '',
      targetDate: args.target_date ?? null,
    })
    .onConflictDoNothing({ target: milestone.id })
    .returning({ id: milestone.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await changes.upsert(tx, 'milestone', args.id);
  return {};
};

export const milestoneUpdate: MutationHandler<'milestone.update'> = async (args, context) => {
  const { tx } = context;
  const current = await lockMilestone(context, args.milestone_id);
  const name = args.name ?? current.name;
  const description = args.description ?? current.description;
  const targetDate = args.target_date === undefined ? current.targetDate : args.target_date;
  if (name === current.name && description === current.description && targetDate === current.targetDate) return {};

  await tx.update(milestone).set({ name, description, targetDate }).where(eq(milestone.id, current.id));
  await changes.upsert(tx, 'milestone', current.id);
  return {};
};

/**
 * `milestone.delete`. Its issues stay, without a milestone, each with a `milestone_changed` entry
 * (`{ from, to: null, reason: 'deleted' }`).
 *
 * Lock order: the project, the milestone, its issues in id order, then the change writer's counter.
 */
export const milestoneDelete: MutationHandler<'milestone.delete'> = async ({ milestone_id }, context) => {
  const { tx, actor } = context;
  const current = await lockMilestone(context, milestone_id);
  const issueIds = (
    await tx
      .select({ id: issue.id })
      .from(issue)
      .where(eq(issue.milestoneId, milestone_id))
      .orderBy(issue.id)
      .for('update')
  ).map((row) => row.id);

  let eventIds: string[] = [];
  if (issueIds.length > 0) {
    await tx.update(issue).set({ milestoneId: null }).where(isAnyUuid(issue.id, issueIds));
    // The number of statements doesn't grow with the issues. The entries' ids ascend with the issues'.
    const written = await tx.execute<{ id: string; issue_id: string }>(sql`
      insert into ${activityEvent} (issue_id, actor_id, kind, data, created_at)
      select l.issue_id, ${actor.userId}::uuid, 'milestone_changed',
        jsonb_build_object('from', ${milestone_id}::uuid, 'to', null, 'reason', 'deleted'), ${writeTime}
      from unnest(${sql.param(issueIds)}::uuid[]) with ordinality as l(issue_id, position)
      order by l.position
      returning id, issue_id`);
    const eventOf = new Map(written.rows.map((event) => [event.issue_id, event.id]));
    eventIds = issueIds.flatMap((id) => eventOf.get(id) ?? []);
  }
  await tx.delete(milestone).where(eq(milestone.id, milestone_id));

  await changes.delete(tx, 'milestone', [current]);
  if (issueIds.length > 0) {
    await changes.upsert(tx, 'issue', issueIds);
    await changes.upsert(tx, 'activity_event', eventIds);
  }
  return {};
};
