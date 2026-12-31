import { NotFoundException } from '@nestjs/common';
import { isClosedStatus, isEstimateOnScale } from '@thrustq/shared';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { claimAttachments, planCopies } from '../../attachment/claim.js';
import { isAnyUuid } from '../../database/database.js';
import {
  activityEventRef,
  assignmentMarker,
  change,
  cycle,
  issue,
  issueAlias,
  issueLabel,
  label,
  milestone,
  project,
  team,
} from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { writeActivity } from './activity.js';
import { assertPersonCanSee, assertProjectNotArchived } from './checks.js';
import { cycleToJoin } from './cycle-layout.js';
import { unassignLostAccess } from './lost-access.js';
import { notifyMentions, recordMentions } from './mention.js';
import { createNotifications, recordNotifications } from './notify.js';
import { recordReferences, relateReferences } from './references.js';
import { chosenStatus, forgetStatusNames, statusChangeDetails } from './status.js';
import { createdStatus, slaClock } from './triage.js';

/** Locks the issue row, then checks visibility (step 3) and `archived` (step 5). Returns the issue as it is now. */
async function lockVisibleIssue(context: MutationContext, issueId: string) {
  const { tx, actor, permissions } = context;
  // Lock first, then check: a concurrent move or edit has committed by the time the checks read the row.
  await tx
    .select({ id: issue.id, at: slaClock(context) })
    .from(issue)
    .where(eq(issue.id, issueId))
    .for('update');
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  await assertProjectNotArchived(tx, current.projectId);
  return current;
}

/** The labels a new issue asks for, in the order asked, each found in the workspace and held against being moved. */
export async function lockNewLabels(
  { tx, actor }: Pick<MutationContext, 'tx' | 'actor'>,
  labelIds: readonly string[],
): Promise<{ id: string; parentId: string | null; isGroup: boolean }[]> {
  const ids = [...new Set(labelIds)];
  if (ids.length === 0) return [];
  const columns = { id: label.id, parentId: label.parentId, isGroup: label.isGroup };
  const inWorkspace = (wanted: string[]) =>
    tx
      .select(columns)
      .from(label)
      .where(and(eq(label.workspaceId, actor.workspaceId), isAnyUuid(label.id, wanted)))
      .orderBy(label.id)
      .for('share');
  const found = await inWorkspace(ids);
  if (found.length !== ids.length) {
    // A label deleted or merged since an offline create was written is left out: the issue is still made. An id the
    // workspace never had is refused.
    const gone = ids.filter((id) => !found.some((row) => row.id === id));
    const deleted = await tx
      .selectDistinct({ id: change.entityId })
      .from(change)
      .where(
        and(
          eq(change.workspaceId, actor.workspaceId),
          eq(change.entity, 'label'),
          eq(change.op, 'delete'),
          isAnyUuid(change.entityId, gone),
        ),
      );
    if (deleted.length !== gone.length) throw new MutationRejection('not_found', 'Not found');
  }
  const groups = [...new Set(found.flatMap((row) => (row.parentId ? [row.parentId] : [])))];
  if (groups.length > 0) await inWorkspace(groups);
  const byId = new Map(found.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/**
 * A group is left out: only a client that doesn't know groups asks for one, and its issue is still made. Of two labels
 * of one group the later one asked for stays, as an add would.
 */
export function oneOfEachGroup(labels: readonly { id: string; parentId: string | null; isGroup: boolean }[]): string[] {
  const slots = new Map<string, string>();
  for (const found of labels) {
    if (found.isGroup) continue;
    slots.set(found.parentId ?? found.id, found.id);
  }
  return [...slots.values()].sort();
}

/**
 * A new estimate has to be on the scale of the team that owns the project, else `validation_failed` (no code of its
 * own: an older client would not know it). Estimates already set stay when the scale changes, so no lock on the team.
 */
async function assertEstimateOnScale({ tx }: MutationContext, projectId: string, estimate: number): Promise<void> {
  const [row] = await tx
    .select({ scale: team.estimateScale })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .where(eq(project.id, projectId));
  if (!row || row.scale === 'none') {
    throw new MutationRejection('validation_failed', "This team doesn't use estimates");
  }
  if (!isEstimateOnScale(row.scale, estimate)) {
    throw new MutationRejection('validation_failed', "The estimate isn't on the team's scale");
  }
}

/**
 * `issue.create` (data-model.md, "Named mutations"; offline). The server gives the number: the project's counter,
 * taken in this transaction, so numbers are unique and never reused (D4). It is the result, and the pull brings the
 * issue, its first alias and its `issue_created` entry.
 *
 * Order of checks: the project visible (step 3), the parent, the labels and the cycle in the workspace (step 3; a cycle
 * of a team the person can't see is `not_found`), the project not archived (step 5), then `id_conflict`,
 * `assignee_no_access`, `invalid_parent`, `invalid_cycle`, then, for the issue API, an estimate off the team's scale (a queued create drops it instead). A rejection rolls the whole mutation back, the counter too,
 * so a rejected create takes no number.
 *
 * Lock order (data-model.md, "Rules that span tables"): the project's counter row first, `no key update` as in
 * `issue.move`, so creates in one project run one after the other and each reads the number the one before it left;
 * then, when a cycle is given, the cycle's team row (see `lockCycle`); then the parent, the assignee's membership, and
 * the change writer's counter last.
 *
 * Writes `issue_created` only. The first assignee and labels are part of the issue, not changes to it, so there is no
 * `assignee_changed` or `label_added`; an assignee other than the creator gets the "new" marker (D24).
 */
export const issueCreate: MutationHandler<'issue.create'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const { id, project_id: projectId, title } = args;
  const cycleId = args.cycle_id ?? null;
  // Locks only a row of this workspace; whether the person may see it is checked below.
  const [locked] = await tx
    .select({ id: project.id, triage: team.triageEnabled, at: slaClock(context) })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .where(and(eq(project.id, projectId), eq(project.workspaceId, actor.workspaceId)))
    .for('no key update', { of: project });
  const inProject = await permissions.assertCanSeeProject(tx, actor, projectId);
  // The project row first, then the cycle's team row: the order of the README's "One lock order" (see `lockCycle`).
  const cycleRow = cycleId === null ? null : await lockCycle(context, cycleId);

  const parentId = args.parent_id ?? null;
  // The issue can't be its own parent. It has no row yet, so the parent lookup below would say not found.
  if (parentId === id) throw new MutationRejection('invalid_parent', "An issue can't be its own parent");
  const parent = parentId === null ? null : await lockVisibleParent(context, parentId);
  const wantedLabels = await lockNewLabels(context, args.label_ids ?? []);
  if (cycleRow) await permissions.assertCanSeeTeam(tx, actor, cycleRow.teamId);
  await assertProjectNotArchived(tx, projectId);

  const [taken] = await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, id));
  if (taken) throw new MutationRejection('id_conflict', 'This id is already in use');
  const assigneeId = args.assignee_id ?? null;
  if (assigneeId !== null)
    await assertPersonCanSee(context, assigneeId, projectId, "The assignee can't see this project");
  if (parent && (parent.projectId !== projectId || parent.parentId !== null)) {
    throw new MutationRejection('invalid_parent', "Can't make this a sub-issue");
  }
  if (cycleRow) assertCycleInTeam(cycleRow, inProject.teamId);
  const estimate = args.estimate ?? null;
  // An estimate the scale stopped having while the create waited offline is left out and the issue is kept
  // (sync-protocol.md, decision 72). The issue API makes no change offline, so there it refuses the request.
  let estimateDropped = false;
  if (estimate !== null) {
    try {
      await assertEstimateOnScale(context, projectId, estimate);
    } catch (error) {
      if (context.direct || !(error instanceof MutationRejection)) throw error;
      estimateDropped = true;
    }
  }
  // As with the estimate: a milestone deleted while the create waited offline is left out and the issue is kept.
  const milestoneId = args.milestone_id ?? null;
  let milestoneDropped = false;
  if (milestoneId !== null) {
    // Held until the commit, so `milestone.delete` waits and then takes the issue out of it.
    const [row] = await tx
      .select({ projectId: milestone.projectId })
      .from(milestone)
      .where(and(eq(milestone.id, milestoneId), eq(milestone.workspaceId, actor.workspaceId)))
      .for('share');
    if (row?.projectId !== projectId) {
      if (context.direct) throw new NotFoundException();
      milestoneDropped = true;
    }
  }
  const chosen = await chosenStatus(context, projectId, args.status_id);
  const status =
    chosen?.category ?? args.status ?? (await createdStatus(context, inProject.teamId, locked?.triage ?? false));
  // Without a cycle of its own, an issue created as started joins the running one, where the team asks for that.
  const joins = cycleId ?? (context.origin === 'import' ? null : await cycleToJoin(context, projectId, null, status));
  const labelIds = oneOfEachGroup(wantedLabels);

  // A duplicate's files (#776). The text is what they leave of it: a file that can't be copied keeps its old link.
  const files = await planCopies(tx, permissions, actor, args.description ?? '', args.attachment_copies ?? []);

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
      description: files.description,
      status,
      statusId: chosen?.id,
      priority: args.priority ?? 'none',
      assigneeId,
      creatorId: actor.userId,
      parentId,
      dueDate: args.due_date ?? null,
      // An import's issues keep the day they were written (#776); nothing is dated after now.
      ...(args.created_at !== undefined && { createdAt: earlier(new Date(args.created_at), context.now) }),
      cycleId: joins,
      estimate: estimateDropped ? null : estimate,
      milestoneId: milestoneDropped ? null : milestoneId,
    })
    .onConflictDoNothing()
    .returning({ id: issue.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  // Files added in the form before the issue was made.
  await claimAttachments(tx, actor, id, files.description);
  await files.insert(id);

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
        assignmentSeenAt: assigneeId === actor.userId || context.origin === 'import' ? assignedAt : null,
      })
      .returning({ id: assignmentMarker.id });
    markerId = marker?.id ?? null;
  }
  const eventId = await writeActivity(context, id, 'issue_created', {});
  // The creator is subscribed by the rules of P7, so there is nobody to tell but an assignee who is someone else.
  const notified =
    assigneeId === null
      ? []
      : await createNotifications(context, {
          issueId: id,
          projectId,
          type: 'assigned',
          to: { userId: assigneeId },
        });
  const written = args.references === false ? '' : (args.description ?? '');
  const referenced = await relateReferences(context, id, '', written);
  const mentioned = await notifyMentions(context, {
    issueId: id,
    projectId,
    before: '',
    after: files.description,
  });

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
  await recordNotifications(tx, notified);
  await recordMentions(tx, mentioned);
  await recordReferences(tx, referenced);
  return {
    number,
    ...(estimateDropped && { estimate_dropped: true as const }),
    ...(milestoneDropped && { milestone_dropped: true as const }),
  };
};

/**
 * A cycle of the workspace, found and then locked through its team: the team row, `no key update`, the lock that
 * `team.set_cycle_settings` takes before it lays out or removes cycles. Turning cycles off deletes the upcoming cycles
 * that have no issue, so an issue joining one has to hold the team until it commits, or the delete would run into the
 * foreign key (`restrict`) instead of finding the issue. Lock order (apps/api/README.md, "One lock order"): after the
 * project row (`issue.create`) and before the issue row (`issue.set_cycle`), as removing a team member takes them. `not_found` for a cycle that isn't there, now
 * or after the lock; whether the person may see its team is `permissions.assertCanSeeTeam`, which the caller checks
 * with its other visibility checks.
 */
async function lockCycle({ tx, actor }: MutationContext, cycleId: string) {
  const [found] = await tx
    .select({ teamId: cycle.teamId })
    .from(cycle)
    .where(and(eq(cycle.id, cycleId), eq(cycle.workspaceId, actor.workspaceId)));
  if (!found) throw new NotFoundException();
  await tx.select({ id: team.id }).from(team).where(eq(team.id, found.teamId)).for('no key update');
  const [row] = await tx.select().from(cycle).where(eq(cycle.id, cycleId));
  if (!row) throw new NotFoundException();
  return row;
}

/** P2: an issue is only in a cycle of the team that owns its project. */
function assertCycleInTeam(cycleRow: { teamId: string }, teamId: string): void {
  if (cycleRow.teamId !== teamId) {
    throw new MutationRejection('invalid_cycle', "The cycle belongs to another team than the issue's project");
  }
}

/** `at`, unless it is after `now`. A year before 1970 is nobody's issue either: PostgreSQL has no year 0. */
const earlier = (at: Date, now: Date) => (at < now && at.getTime() >= 0 ? at : now);

/** The parent of a new issue, locked `for share` so a move or an edit of it commits first. Not visible is not found. */
async function lockVisibleParent({ tx, actor, permissions }: MutationContext, parentId: string) {
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, parentId)).for('share');
  return permissions.assertCanSeeIssue(tx, actor, parentId);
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

/**
 * `issue.set_status`, last write wins (ADR 0002): both changes are in Activity. Every subscriber but the person gets a
 * `status_changed` notification with `{ from, to }` (P7).
 */
export const issueSetStatus: MutationHandler<'issue.set_status'> = async (args, context) => {
  const { issue_id } = args;
  const current = await lockVisibleIssue(context, issue_id);
  // A status of the team wins over the category the client thought it had.
  const chosen = await chosenStatus(context, current.projectId, args.status_id);
  const status = chosen?.category ?? args.status;
  if (current.status === status && (!chosen || chosen.id === current.statusId)) return {};

  // Reopening an archived issue takes it out of the archive: open work doesn't hide.
  const reopened = current.archivedAt !== null && !isClosedStatus(status);
  const joins = current.cycleId === null ? await cycleToJoin(context, current.projectId, current.status, status) : null;
  const [updated] = await context.tx
    .update(issue)
    .set({
      status,
      ...(chosen && { statusId: chosen.id }),
      ...(reopened && { archivedAt: null }),
      ...(joins && { cycleId: joins }),
    })
    .where(eq(issue.id, issue_id))
    .returning({ statusId: issue.statusId });
  if (!updated) throw new Error(`Issue ${issue_id} does not exist`);
  const details = await statusChangeDetails(context.tx, current, { status, statusId: updated.statusId });
  const change = { from: current.status, to: status, ...details };
  const eventId = await writeActivity(context, issue_id, 'status_changed', change);
  const unarchivedId = reopened ? await writeActivity(context, issue_id, 'unarchived', {}) : null;
  const joinedId = joins ? await writeActivity(context, issue_id, 'cycle_changed', { from: null, to: joins }) : null;
  const notified = await createNotifications(context, {
    issueId: issue_id,
    projectId: current.projectId,
    type: 'status_changed',
    data: change,
  });
  await changes.upsert(context.tx, 'issue', issue_id);
  const eventIds = [eventId, unarchivedId, joinedId].filter((id) => id !== null);
  await changes.upsert(context.tx, 'activity_event', eventIds);
  await recordNotifications(context.tx, notified);
  return {};
};

/**
 * `issue.snooze`: out of the triage queue until a time, or back in it with `null`. Only an issue in triage is snoozed,
 * so one accepted meanwhile is left as it is. No Activity: nothing about the issue changed, only when to look at it.
 */
export const issueSnooze: MutationHandler<'issue.snooze'> = async ({ issue_id, until }, context) => {
  const current = await lockVisibleIssue(context, issue_id);
  const snoozedUntil = until === null ? null : new Date(until);
  if (current.status !== 'triage' || (current.snoozedUntil?.getTime() ?? null) === (snoozedUntil?.getTime() ?? null))
    return {};

  await context.tx
    .update(issue)
    .set({ snoozedUntil, snoozedBy: until === null ? null : context.actor.userId, updatedAt: sql`${issue.updatedAt}` })
    .where(eq(issue.id, issue_id));
  await changes.upsert(context.tx, 'issue', issue_id);
  return {};
};

/**
 * `issue.set_description` (ADR 0002, Conflicts): the one field that is not last write wins. It carries the
 * `description_version` the text was written against and is rejected `description_conflict` (with the current version,
 * and nothing written) when the issue has moved on, so a person's text is never silently replaced by another's.
 * Otherwise the version goes up by one and the result carries it. The check runs under the issue's row lock, so two
 * writes against the same version are serialised and the second one is the stale one.
 *
 * The conflict is checked before the no-op: a stale write is always rejected, even when its text happens to equal the
 * current one, so a client's `base_version` is never silently accepted. Only a write on the current version with the
 * text the issue already has is a no-op (no version bump, no Activity), and it answers the current version.
 * `description_changed` holds the new version, not the text. A person the new text mentions and the old one did not is told
 * and subscribed (P9; `mention.ts`).
 */
export const issueSetDescription: MutationHandler<'issue.set_description'> = async (
  { issue_id, description, base_version },
  context,
) => {
  const current = await lockVisibleIssue(context, issue_id);
  if (base_version !== current.descriptionVersion) {
    throw new MutationRejection('description_conflict', 'The description changed since it was loaded', {
      current_version: current.descriptionVersion,
    });
  }
  if (current.description === description) return { description_version: current.descriptionVersion };

  const version = current.descriptionVersion + 1;
  await context.tx.update(issue).set({ description, descriptionVersion: version }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'description_changed', { version });
  const referenced = await relateReferences(context, issue_id, current.description, description);
  const mentioned = await notifyMentions(context, {
    issueId: issue_id,
    projectId: current.projectId,
    before: current.description,
    after: description,
  });
  await changes.upsert(context.tx, 'issue', issue_id);
  await changes.upsert(context.tx, 'activity_event', eventId);
  await recordMentions(context.tx, mentioned);
  await recordReferences(context.tx, referenced);
  return { description_version: version };
};

/** `issue.set_priority`, last write wins (ADR 0002): both changes are in Activity. */
export const issueSetPriority: MutationHandler<'issue.set_priority'> = async ({ issue_id, priority }, context) => {
  const current = await lockVisibleIssue(context, issue_id);
  if (current.priority === priority) return {};

  await context.tx.update(issue).set({ priority }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'priority_changed', { from: current.priority, to: priority });
  await changes.upsert(context.tx, 'issue', issue_id);
  await changes.upsert(context.tx, 'activity_event', eventId);
  return {};
};

/**
 * `issue.set_due_date` (a Should, kept apart from the other fields so it can be dropped): last write wins, `null`
 * clears it. Nothing else depends on it.
 */
export const issueSetDueDate: MutationHandler<'issue.set_due_date'> = async ({ issue_id, due_date }, context) => {
  const current = await lockVisibleIssue(context, issue_id);
  if (current.dueDate === due_date) return {};

  await context.tx.update(issue).set({ dueDate: due_date }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'due_date_changed', { from: current.dueDate, to: due_date });
  await changes.upsert(context.tx, 'issue', issue_id);
  await changes.upsert(context.tx, 'activity_event', eventId);
  return {};
};

/** `issue.set_estimate`, last write wins. Taking the estimate away is always allowed. */
export const issueSetEstimate: MutationHandler<'issue.set_estimate'> = async ({ issue_id, estimate }, context) => {
  const current = await lockVisibleIssue(context, issue_id);
  if (current.estimate === estimate) return {};
  if (estimate !== null) await assertEstimateOnScale(context, current.projectId, estimate);

  await context.tx.update(issue).set({ estimate }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'estimate_changed', { from: current.estimate, to: estimate });
  await changes.upsert(context.tx, 'issue', issue_id);
  await changes.upsert(context.tx, 'activity_event', eventId);
  return {};
};

/**
 * Locks the project the issue is in, `no key update`, and returns its id (null when there is no such issue in this
 * workspace; the visibility check that follows rejects it). The lock every change that reduces access to a project
 * takes first, so an assignment waits for it and then sees the access as it is after it, or the reduction waits for
 * the assignment and then unassigns the new assignee too (D9). Without it, an assignment that passed its check just
 * before the person lost access would commit after the unassigning had looked, and the person would be assigned an
 * issue they can't see. Read without a lock: the issue may move before it is locked, which the caller checks.
 */
async function lockProjectOfIssue({ tx, actor }: MutationContext, issueId: string): Promise<string | null> {
  const [row] = await tx
    .select({ projectId: project.id })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(and(eq(issue.id, issueId), eq(project.workspaceId, actor.workspaceId)));
  if (!row) return null;
  await tx.select({ id: project.id }).from(project).where(eq(project.id, row.projectId)).for('no key update');
  return row.projectId;
}

/**
 * `issue.set_assignee`, last write wins. Anyone who can see the issue may assign it to a current member of the
 * workspace who can see its project, else `assignee_no_access` (D9), or unassign it with `null`.
 *
 * The "new" marker (D7, D24, data-model.md "assignment_marker") is one row per issue, for its current assignee: the
 * old row is deleted and, for a new assignee, a new one is written with the "new" state (`assignment_seen_at` null),
 * or already seen when the person assigns themselves (F16), as in `issue.create`. Unassigning only deletes it. It is a
 * new row, not an update of the old one, so the old assignee's pull gets a delete and the new assignee's an upsert
 * (the marker is in the user's scope). Activity: `assignee_changed` with `reason: null` (`lost_access` is D9's). The new assignee gets an `assigned`
 * notification (`notify.ts`), not when it is themselves and not when someone is unassigned.
 *
 * Lock order (data-model.md, "Rules that span tables"): the issue's project (when assigning someone: see
 * `lockProjectOfIssue`), the issue, the assignee's membership, then the change writer's counter.
 */
export const issueSetAssignee: MutationHandler<'issue.set_assignee'> = async ({ issue_id, assignee_id }, context) => {
  const { tx, actor } = context;
  const lockedProjectId = assignee_id === null ? null : await lockProjectOfIssue(context, issue_id);
  const current = await lockVisibleIssue(context, issue_id);
  if (assignee_id !== null && lockedProjectId !== current.projectId) {
    // Moved while this waited for its lock: the project it is in now is the one the assignee has to see. Rare, and
    // the one place that takes a project lock after an issue lock.
    await tx.select({ id: project.id }).from(project).where(eq(project.id, current.projectId)).for('no key update');
  }
  if (current.assigneeId === assignee_id) return {};
  if (assignee_id !== null)
    await assertPersonCanSee(context, assignee_id, current.projectId, "The assignee can't see this project");

  await tx.update(issue).set({ assigneeId: assignee_id }).where(eq(issue.id, issue_id));
  const replaced = await tx.delete(assignmentMarker).where(eq(assignmentMarker.issueId, issue_id)).returning();
  let markerId: string | null = null;
  if (assignee_id !== null) {
    const assignedAt = new Date();
    const [marker] = await tx
      .insert(assignmentMarker)
      .values({
        issueId: issue_id,
        userId: assignee_id,
        assignedAt,
        assignmentSeenAt: assignee_id === actor.userId ? assignedAt : null,
      })
      .returning({ id: assignmentMarker.id });
    markerId = marker?.id ?? null;
  }
  const eventId = await writeActivity(context, issue_id, 'assignee_changed', {
    from: current.assigneeId,
    to: assignee_id,
    reason: null,
  });
  // The new assignee, unless they assigned it to themselves (P7). Unassigning tells nobody.
  const notified =
    assignee_id === null
      ? []
      : await createNotifications(context, {
          issueId: issue_id,
          projectId: current.projectId,
          type: 'assigned',
          to: { userId: assignee_id },
        });

  await changes.upsert(tx, 'issue', issue_id);
  if (replaced.length > 0) await changes.delete(tx, 'assignment_marker', replaced);
  if (markerId) await changes.upsert(tx, 'assignment_marker', markerId);
  await changes.upsert(tx, 'activity_event', eventId);
  await recordNotifications(tx, notified);
  return {};
};

/**
 * `issue.set_parent` (a Should; data-model.md, "Named mutations"; offline), last write wins, `null` makes the issue a
 * top-level issue again. Sub-issues are one level in one project, so `invalid_parent` (step 6) when the parent is the
 * issue itself, is in another project, has a parent, or the issue has sub-issues of its own. Each of those also rules
 * out a cycle: with one level, an issue can't be above itself.
 *
 * Order of checks: the issue and the parent visible (step 3, `not_found`; a parent in another project the person can
 * see is not "not found", it is `invalid_parent`), the issue's project not archived (step 5), then the no-op (the
 * parent it already has), then `invalid_parent`. Writes `parent_changed` with `{ from, to }`; the parent's row is
 * not written, it holds no list of its sub-issues.
 *
 * Locks: the issue and the parent, `for update`, in one statement in id order, the order `issue.move` takes an issue
 * and its sub-issues in. Every change the rule depends on locks one of the two: another `issue.set_parent` of either,
 * `issue.move` of either (and of a sub-issue of the issue, which it locks too), and `issue.create` under the parent
 * (`for share`). So A under B and B under A at once run one after the other and the second finds the first's result,
 * and two changes can't each pass a check the other undoes (a second level). The checks read after the locks, so a
 * parent that moved to another project meanwhile is `invalid_parent`, never a foreign key error.
 */
export const issueSetParent: MutationHandler<'issue.set_parent'> = async ({ issue_id, parent_id }, context) => {
  const { tx, actor, permissions } = context;
  const ids = parent_id === null ? [issue_id] : [issue_id, parent_id];
  // Only rows of this workspace are locked; whether the person may see them is checked below.
  await tx
    .select({ id: issue.id })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(and(eq(project.workspaceId, actor.workspaceId), isAnyUuid(issue.id, ids)))
    .orderBy(issue.id)
    .for('update', { of: issue });
  const current = await permissions.assertCanSeeIssue(tx, actor, issue_id);
  const parent = parent_id === null ? null : await permissions.assertCanSeeIssue(tx, actor, parent_id);
  await assertProjectNotArchived(tx, current.projectId);
  if (current.parentId === parent_id) return {};

  if (parent) {
    if (parent.id === issue_id) throw new MutationRejection('invalid_parent', "An issue can't be its own parent");
    if (parent.projectId !== current.projectId) {
      throw new MutationRejection('invalid_parent', 'The parent is in another project');
    }
    if (parent.parentId !== null) throw new MutationRejection('invalid_parent', 'The parent is a sub-issue itself');
    // Those in the trash don't count: restoring one checks these rules again.
    const [subIssue] = await tx
      .select({ id: issue.id })
      .from(issue)
      .where(and(eq(issue.parentId, issue_id), isNull(issue.deletedAt)))
      .limit(1);
    if (subIssue) throw new MutationRejection('invalid_parent', 'The issue has sub-issues of its own');
  }

  // Choosing a parent also forgets the one the issue lost to the trash.
  await tx.update(issue).set({ parentId: parent_id, detachedParentId: null }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'parent_changed', { from: current.parentId, to: parent_id });
  await changes.upsert(tx, 'issue', issue_id);
  await changes.upsert(tx, 'activity_event', eventId);
  return {};
};

/**
 * `issue.set_cycle` (P2, docs/product/cycles.md; offline), last write wins, `null` takes the issue out of its cycle.
 * Anyone who can see the issue sets it, in a cycle of the team that owns the issue's project. Whether cycles are on for
 * the team, and whether the cycle has started or ended, are not checked: P2 says neither.
 *
 * Order of checks (sync-protocol.md, "Order of checks"): the issue visible (step 3, `not_found`), the cycle in the
 * workspace and its team visible to the person (step 3: a cycle of a team they can't see is `not_found`, the same as
 * one that doesn't exist), the project not archived (step 5), then the no-op (the cycle it already has), then
 * `invalid_cycle` (step 6) for a cycle of a team the person can see that is not the issue's team. Writes
 * `cycle_changed` with the cycle ids `{ from, to }`.
 *
 * Lock order: the cycle's team (see `lockCycle`), then the issue. The team of the issue's project is read after the
 * issue lock, so an issue that moved to another team while this waited is `invalid_cycle`, never written.
 */
export const issueSetCycle: MutationHandler<'issue.set_cycle'> = async ({ issue_id, cycle_id }, context) => {
  const { tx, actor, permissions } = context;
  const cycleRow = cycle_id === null ? null : await lockCycle(context, cycle_id);
  // `lockVisibleIssue` is not used: it also checks `archived` (step 5), which must come after the cycle's team is
  // known to be visible (step 3). Otherwise an archived project would answer `archived` for a cycle of a team the
  // person can't see, and `not_found` for one that doesn't exist.
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issue_id)).for('update');
  const current = await permissions.assertCanSeeIssue(tx, actor, issue_id);
  if (cycleRow) await permissions.assertCanSeeTeam(tx, actor, cycleRow.teamId);
  await assertProjectNotArchived(tx, current.projectId);
  if (current.cycleId === cycle_id) return {};
  if (cycleRow) {
    const [owner] = await tx.select({ teamId: project.teamId }).from(project).where(eq(project.id, current.projectId));
    if (!owner) throw new Error(`Project ${current.projectId} does not exist`);
    assertCycleInTeam(cycleRow, owner.teamId);
  }

  await tx.update(issue).set({ cycleId: cycle_id }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'cycle_changed', { from: current.cycleId, to: cycle_id });
  await changes.upsert(tx, 'issue', issue_id);
  await changes.upsert(tx, 'activity_event', eventId);
  return {};
};

/**
 * `issue.set_milestone`, last write wins: a milestone of the issue's project, or `null`. The checks of
 * `issue.set_status`, and the milestone named must be one of the issue's project, else `not_found` (one of a project the
 * person can't see looks the same as one that does not exist). Setting the milestone it has is a no-op. Writes
 * `milestone_changed` with the milestone ids `{ from, to }`.
 *
 * Lock order: the milestone (`for share`, so `milestone.delete` waits and then takes the issue out of it), then the
 * issue, then the change writer's counter.
 */
export const issueSetMilestone: MutationHandler<'issue.set_milestone'> = async (
  { issue_id, milestone_id },
  context,
) => {
  const { tx, actor, permissions } = context;
  const [target] =
    milestone_id === null
      ? []
      : await tx
          .select({ projectId: milestone.projectId })
          .from(milestone)
          .where(and(eq(milestone.id, milestone_id), eq(milestone.workspaceId, actor.workspaceId)))
          .for('share');
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issue_id)).for('update');
  const current = await permissions.assertCanSeeIssue(tx, actor, issue_id);
  if (milestone_id !== null && target?.projectId !== current.projectId) throw new NotFoundException();
  await assertProjectNotArchived(tx, current.projectId);
  if (current.milestoneId === milestone_id) return {};

  await tx.update(issue).set({ milestoneId: milestone_id }).where(eq(issue.id, issue_id));
  const eventId = await writeActivity(context, issue_id, 'milestone_changed', {
    from: current.milestoneId,
    to: milestone_id,
  });
  await changes.upsert(tx, 'issue', issue_id);
  await changes.upsert(tx, 'activity_event', eventId);
  return {};
};

/**
 * `issue.move` (data-model.md, "Named mutations"; online). Needs the issue and the target visible, neither project
 * archived. The issue gets the target's next number and a new alias (the old ones stay), a `moved` entry with its two
 * refs, loses its parent, and its sub-issues lose theirs (a parent is always in the same project), each with a
 * `parent_changed` entry. A move to a project of another team clears the issue's cycle (P2, like D9 for the assignee),
 * with a `cycle_changed` entry. Then D9: an assignee who can't see the target is unassigned. A move into the project it
 * is in is a no-op with its number.
 *
 * That entry holds no cycle id: `{ from: null, to: null, reason: 'moved' }`. Its readers are the people of the new team,
 * who must not receive an id of a cycle of the old one (cycle rows are team data, so they couldn't resolve it anyway).
 * The `moved` entry does the same for projects with its refs. An entry written earlier by `issue.set_cycle` keeps its
 * ids, which no longer resolve for them: the sentence then says "a cycle".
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

  // A milestone belongs to one project: the issue leaves it in the same statement (`issue_milestone_fk`).
  await tx
    .update(issue)
    .set({ projectId: target.id, number, parentId: null, detachedParentId: null, milestoneId: null })
    .where(eq(issue.id, issue_id));
  // No milestone id in the entry: its readers see the new project, and need not see the old one's.
  if (current.milestoneId !== null) {
    await writeActivity(context, issue_id, 'milestone_changed', { from: null, to: null, reason: 'moved' });
  }
  await tx.insert(issueAlias).values({ issueId: issue_id, projectId: target.id, number });
  // Losing its parent is a change to the issue, so it has its Activity entry (ADR 0002 invariant), before `moved`.
  if (current.parentId !== null) {
    await writeActivity(context, issue_id, 'parent_changed', { from: current.parentId, to: null });
  }
  const [from] = await tx.select({ teamId: project.teamId }).from(project).where(eq(project.id, current.projectId));
  if (!from) throw new Error(`Project ${current.projectId} does not exist`);
  if (from.teamId !== target.teamId) {
    // A cycle belongs to one team: a move to a project of another team takes the issue out of it.
    if (current.cycleId !== null) {
      await tx.update(issue).set({ cycleId: null }).where(eq(issue.id, issue_id));
      await writeActivity(context, issue_id, 'cycle_changed', { from: null, to: null, reason: 'moved' });
    }
    await forgetStatusNames(tx, issue_id);
  }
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
