import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { initiativeParentProblem, isWorkspaceAdmin } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import {
  initiative,
  initiativeProject,
  initiativeUpdate,
  pageNotification,
  pageSubscription,
} from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockVisibleProject } from './checks.js';
import { dropFavoritesOf } from './favorite.js';
import { createPageNotifications, recordPageNotifications } from './notify-page.js';

// Initiatives and their updates (#709, all online). Every member of the workspace who is not a guest sees an initiative
// and may create and change one (#715); push has checked the membership. Its projects are another matter: each is added or taken out only by
// someone who can see that project, and its row is in the project's sync scope. So nothing here writes the
// initiative's own row when its projects change: an `updated_at` would tell everyone that something hidden did.
//
// Lock order: the tree of the workspace's initiatives, the project row, then the initiative row, then a membership,
// then the change writer's counter.

/** A guest sees no initiative, so for them none exists. */
async function assertSeesInitiatives({ tx, actor, permissions }: MutationContext): Promise<void> {
  if ((await permissions.assertMember(tx, actor)).role === 'guest') throw new NotFoundException();
}

/** The initiative of this workspace, locked. `not_found` for one that doesn't exist, or for a guest. */
async function lockInitiative(context: MutationContext, initiativeId: string, strength: 'share' | 'update') {
  const { tx, actor } = context;
  await assertSeesInitiatives(context);
  const [row] = await tx
    .select()
    .from(initiative)
    .where(and(eq(initiative.id, initiativeId), eq(initiative.workspaceId, actor.workspaceId)))
    .for(strength === 'update' ? 'no key update' : 'share');
  if (!row) throw new NotFoundException();
  return row;
}

/**
 * `membership_invalid` unless the owner is a current member of the workspace and not a guest, who couldn't see it.
 * Their membership is locked until the commit, so removing or demoting them waits and then takes the owner off.
 */
async function assertOwnerIsMember({ tx, actor, permissions }: MutationContext, userId: string) {
  const [member] = await permissions.lockCurrentMembers(tx, actor.workspaceId, [userId]);
  if (!member) throw new MutationRejection('membership_invalid', 'The owner is not in the workspace');
  const role = (await permissions.currentRoles(tx, actor.workspaceId, [userId])).get(userId);
  if (role === 'guest') throw new MutationRejection('membership_invalid', 'A guest can’t own an initiative');
}

/**
 * Held until the commit by whatever changes which initiative is part of which (#810), so two changes can't close a loop
 * or go past the depth between them.
 */
async function lockTree({ tx, actor }: MutationContext): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`initiative-tree:${actor.workspaceId}`}, 0))`);
}

/** `parentId` can be the parent of `initiativeId`: an initiative of the workspace, no loop, not too deep. */
async function assertParent({ tx, actor }: MutationContext, initiativeId: string, parentId: string): Promise<void> {
  const rows = await tx
    .select({ id: initiative.id, parent_id: initiative.parentId })
    .from(initiative)
    .where(eq(initiative.workspaceId, actor.workspaceId));
  const tree = new Map(rows.map((row) => [row.id, row]));
  if (!tree.has(parentId)) throw new NotFoundException();
  const problem = initiativeParentProblem(tree, initiativeId, parentId);
  if (problem === 'cycle') {
    throw new MutationRejection('validation_failed', 'An initiative can’t be part of itself');
  }
  if (problem === 'too_deep') throw new MutationRejection('validation_failed', 'Initiatives would nest too deep');
}

export const initiativeCreate: MutationHandler<'initiative.create'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  await permissions.assertNotGuest(tx, actor);
  if (args.parent_id != null) {
    await lockTree(context);
    await assertParent(context, args.id, args.parent_id);
  }
  if (args.owner_id != null) await assertOwnerIsMember(context, args.owner_id);
  const created = await tx
    .insert(initiative)
    .values({
      id: args.id,
      workspaceId: actor.workspaceId,
      name: args.name,
      description: args.description ?? '',
      icon: args.icon ?? null,
      color: args.color ?? null,
      status: args.status ?? 'planned',
      ownerId: args.owner_id ?? null,
      creatorId: actor.userId,
      targetDate: args.target_date ?? null,
      parentId: args.parent_id ?? null,
    })
    .onConflictDoNothing({ target: initiative.id })
    .returning({ id: initiative.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await changes.upsert(tx, 'initiative', args.id);
  return {};
};

/** Only the fields sent are written, so two people changing different fields both win. Values it has are a no-op. */
export const initiativeEdit: MutationHandler<'initiative.update'> = async (args, context) => {
  const { tx } = context;
  if (args.parent_id !== undefined) {
    await assertSeesInitiatives(context);
    await lockTree(context);
  }
  const current = await lockInitiative(context, args.initiative_id, 'update');
  if (args.parent_id != null && args.parent_id !== current.parentId) {
    await assertParent(context, current.id, args.parent_id);
  }
  if (args.owner_id != null && args.owner_id !== current.ownerId) await assertOwnerIsMember(context, args.owner_id);

  const next = {
    name: args.name,
    description: args.description,
    icon: args.icon,
    color: args.color,
    status: args.status,
    ownerId: args.owner_id,
    targetDate: args.target_date,
    parentId: args.parent_id,
  };
  const changed = Object.entries(next).filter(
    ([key, value]) => value !== undefined && value !== current[key as keyof typeof next],
  );
  if (changed.length === 0) return {};

  await tx.update(initiative).set(Object.fromEntries(changed)).where(eq(initiative.id, current.id));
  await changes.upsert(tx, 'initiative', current.id);
  return {};
};

/**
 * `initiative.delete`: its creator, or an owner or admin of the workspace. Not its owner: any member may name themselves that, so
 * it would let anyone delete anyone's initiative and the updates in it. The projects stay; the links to them and the
 * updates go, each with its change, so every copy drops what it held.
 */
export const initiativeDelete: MutationHandler<'initiative.delete'> = async ({ initiative_id }, context) => {
  const { tx, actor, permissions } = context;
  await assertSeesInitiatives(context);
  await lockTree(context);
  // `for update`: adding a project or posting an update holds the row `for share`, so neither slips in between.
  const [current] = await tx
    .select()
    .from(initiative)
    .where(and(eq(initiative.id, initiative_id), eq(initiative.workspaceId, actor.workspaceId)))
    .for('update');
  if (!current) throw new NotFoundException();
  if (current.creatorId !== actor.userId) await permissions.assertAdmin(tx, actor);

  const links = await tx.delete(initiativeProject).where(eq(initiativeProject.initiativeId, current.id)).returning();
  const reports = await tx.delete(initiativeUpdate).where(eq(initiativeUpdate.initiativeId, current.id)).returning();
  const notes = await tx.delete(pageNotification).where(eq(pageNotification.initiativeId, current.id)).returning();
  const choices = await tx.delete(pageSubscription).where(eq(pageSubscription.initiativeId, current.id)).returning();
  const favorites = await dropFavoritesOf(tx, 'initiative', [current.id]);
  // Its sub-initiatives move up to where it was.
  const children = await tx
    .update(initiative)
    .set({ parentId: current.parentId })
    .where(eq(initiative.parentId, current.id))
    .returning({ id: initiative.id });
  await tx.delete(initiative).where(eq(initiative.id, current.id));

  if (children.length > 0) {
    await changes.upsert(
      tx,
      'initiative',
      children.map((child) => child.id),
    );
  }
  if (notes.length > 0) await changes.delete(tx, 'page_notification', notes);
  if (choices.length > 0) await changes.delete(tx, 'page_subscription', choices);
  if (favorites.length > 0) await changes.delete(tx, 'favorite', favorites);
  if (links.length > 0) await changes.delete(tx, 'initiative_project', links);
  if (reports.length > 0) await changes.delete(tx, 'initiative_update', reports);
  await changes.delete(tx, 'initiative', [current]);
  return {};
};

/** A project the person can see joins the initiative; an archived one too, since the project itself doesn't change. */
export const initiativeAddProject: MutationHandler<'initiative.add_project'> = async (args, context) => {
  const { tx, actor } = context;
  await lockVisibleProject(context, args.project_id);
  await lockInitiative(context, args.initiative_id, 'share');
  const added = await tx
    .insert(initiativeProject)
    .values({ workspaceId: actor.workspaceId, initiativeId: args.initiative_id, projectId: args.project_id })
    .onConflictDoNothing({ target: [initiativeProject.initiativeId, initiativeProject.projectId] })
    .returning({ id: initiativeProject.id });
  const [link] = added;
  if (link) await changes.upsert(tx, 'initiative_project', link.id);
  return {};
};

export const initiativeRemoveProject: MutationHandler<'initiative.remove_project'> = async (args, context) => {
  const { tx } = context;
  await lockVisibleProject(context, args.project_id);
  await lockInitiative(context, args.initiative_id, 'share');
  const removed = await tx
    .delete(initiativeProject)
    .where(
      and(eq(initiativeProject.initiativeId, args.initiative_id), eq(initiativeProject.projectId, args.project_id)),
    )
    .returning();
  if (removed.length > 0) await changes.delete(tx, 'initiative_project', removed);
  return {};
};

/** The update of this workspace, locked. Its author changes it; with `adminToo`, an owner or admin also. */
async function lockReport(context: MutationContext, updateId: string, { adminToo }: { adminToo: boolean }) {
  const { tx, actor, permissions } = context;
  await assertSeesInitiatives(context);
  const [current] = await tx
    .select()
    .from(initiativeUpdate)
    .where(and(eq(initiativeUpdate.id, updateId), eq(initiativeUpdate.workspaceId, actor.workspaceId)))
    .for('update');
  if (!current) throw new NotFoundException();
  if (current.authorId !== actor.userId) {
    const admin = adminToo && isWorkspaceAdmin((await permissions.assertMember(tx, actor)).role);
    if (!admin) throw new ForbiddenException();
  }
  return current;
}

const insertReport = (tx: Transaction, values: typeof initiativeUpdate.$inferInsert) =>
  tx
    .insert(initiativeUpdate)
    .values(values)
    .onConflictDoNothing({ target: initiativeUpdate.id })
    .returning({ id: initiativeUpdate.id });

export const initiativeUpdateCreate: MutationHandler<'initiative_update.create'> = async (args, context) => {
  const { tx, actor } = context;
  await lockInitiative(context, args.initiative_id, 'share');
  const created = await insertReport(tx, {
    id: args.id,
    workspaceId: actor.workspaceId,
    initiativeId: args.initiative_id,
    authorId: actor.userId,
    health: args.health,
    body: args.body,
  });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  const notified = await createPageNotifications(context, {
    subject: { initiativeId: args.initiative_id },
    type: 'initiative_updated',
    commentId: args.id,
    data: { health: args.health },
  });
  await changes.upsert(tx, 'initiative_update', args.id);
  await recordPageNotifications(tx, notified);
  return {};
};

/**
 * `initiative.subscribe` and `.unsubscribe` (#810): the person's one choice for the initiative. One that says the same
 * already is a no-op.
 */
async function setSubscribed(context: MutationContext, initiativeId: string, subscribed: boolean) {
  const { tx, actor } = context;
  await lockInitiative(context, initiativeId, 'share');
  const [changed] = await tx
    .insert(pageSubscription)
    .values({ workspaceId: actor.workspaceId, userId: actor.userId, initiativeId, subscribed })
    .onConflictDoUpdate({
      target: [pageSubscription.userId, pageSubscription.initiativeId],
      set: { subscribed },
      setWhere: sql`${pageSubscription.subscribed} is distinct from ${subscribed}`,
    })
    .returning({ id: pageSubscription.id });
  if (changed) await changes.upsert(tx, 'page_subscription', changed.id);
  return {};
}

export const initiativeSubscribe: MutationHandler<'initiative.subscribe'> = ({ initiative_id }, context) =>
  setSubscribed(context, initiative_id, true);

export const initiativeUnsubscribe: MutationHandler<'initiative.unsubscribe'> = ({ initiative_id }, context) =>
  setSubscribed(context, initiative_id, false);

export const initiativeUpdateEdit: MutationHandler<'initiative_update.edit'> = async (args, context) => {
  const { tx } = context;
  const current = await lockReport(context, args.initiative_update_id, { adminToo: false });
  const health = args.health ?? current.health;
  const body = args.body ?? current.body;
  if (health === current.health && body === current.body) return {};

  await tx
    .update(initiativeUpdate)
    .set({ health, body, editedAt: sql`now()` })
    .where(eq(initiativeUpdate.id, current.id));
  await changes.upsert(tx, 'initiative_update', current.id);
  return {};
};

export const initiativeUpdateDelete: MutationHandler<'initiative_update.delete'> = async (
  { initiative_update_id },
  context,
) => {
  const { tx } = context;
  const current = await lockReport(context, initiative_update_id, { adminToo: true });
  await tx.delete(initiativeUpdate).where(eq(initiativeUpdate.id, current.id));
  await changes.delete(tx, 'initiative_update', [current]);
  return {};
};
