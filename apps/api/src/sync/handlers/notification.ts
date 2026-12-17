import { notificationPreferenceOf, typesWithInAppOff } from '@thrustq/shared';
import { and, asc, eq, inArray, isNull, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { issue, issueSubscription, notification, notificationPreference, project } from '../../database/schema.js';
import { projectVisibleTo } from '../../permission/visibility.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';

// Notifications (#431; P7 to P11; data-model.md "notification", sync-protocol.md decision 50): what a person does with
// their own Inbox, their own subscriptions and their own switches. The notifications themselves are written by the
// server, not here (#434). Every row is in its owner's user scope, so each change reaches that person's devices only.
// None of these writes Activity: a notification is not issue data, and the issue's `updated_at` doesn't change.
//
// "Own rows only": a notification of another person looks exactly like one that doesn't exist (`not_found`), and so
// does one about an issue the person can't see (P8). None of them checks the archived state of the project: reading
// the Inbox is not an edit, as with "mark as seen".

/** Notifications `notification.mark_all_read` updates and logs per statement. */
const MARK_ALL_READ_CHUNK = 5000;

/**
 * The person's own notification, locked after its issue row (the order `issue.move` and `assignment.mark_seen` use, so a
 * move is either before this mutation, and the issue's project is already the new one, or after it). `not_found` for a
 * notification that doesn't exist, belongs to someone else, is in another workspace, or is about an issue the person
 * can't see: one answer for all, so an id says nothing about other people's notifications or hidden issues.
 */
async function lockVisibleOwnNotification(context: MutationContext, notificationId: string) {
  const { tx, actor, permissions } = context;
  const own = and(
    eq(notification.id, notificationId),
    eq(notification.userId, actor.userId),
    eq(notification.workspaceId, actor.workspaceId),
  );
  const [named] = await tx.select({ issueId: notification.issueId }).from(notification).where(own);
  if (!named) throw new MutationRejection('not_found', 'Not found');

  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, named.issueId)).for('update');
  await permissions.assertCanSeeIssue(tx, actor, named.issueId);
  const [row] = await tx.select().from(notification).where(own).for('update');
  if (!row) throw new MutationRejection('not_found', 'Not found');
  return row;
}

/**
 * `notification.mark_read`, offline. Sets `read_at` of the person's own unread notification. One that is read already is
 * a no-op that writes nothing.
 */
export const notificationMarkRead: MutationHandler<'notification.mark_read'> = async (args, context) => {
  const row = await lockVisibleOwnNotification(context, args.notification_id);
  if (row.readAt !== null) return {};
  await context.tx.update(notification).set({ readAt: context.now }).where(eq(notification.id, row.id));
  await changes.upsert(context.tx, 'notification', row.id);
  return {};
};

/** `notification.mark_unread`, offline. Clears `read_at` of the person's own read notification; an unread one is a no-op. */
export const notificationMarkUnread: MutationHandler<'notification.mark_unread'> = async (args, context) => {
  const row = await lockVisibleOwnNotification(context, args.notification_id);
  if (row.readAt === null) return {};
  await context.tx.update(notification).set({ readAt: null }).where(eq(notification.id, row.id));
  await changes.upsert(context.tx, 'notification', row.id);
  return {};
};

/**
 * `notification.mark_all_read`, offline: every unread notification of the person in the workspace that the Inbox shows,
 * one `upsert` each. None left is a no-op.
 *
 * "That the Inbox shows" (#491) is two rules. The person must see the issue (P8: one about an issue they can't see is
 * not theirs to touch). And the **current** in-app switch of the notification's type must be on, read from the
 * person's preference rows in this transaction, with the defaults of P11 for a type with no row (`typesWithInAppOff`,
 * the rule the client's optimistic change and the Inbox selector use too). A row kept only for the email digest (in-app
 * off, email on) stays unread: the person never saw it, and the digest (#445) mails only what is still unread.
 *
 * The preference rows are not locked: a switch changed in another transaction a moment later decides for the next
 * "mark all", not this one. Unlike the client, which reads its local copy, the server reads the truth, so a device whose
 * copy of a switch is stale gets the server's answer at the next pull.
 *
 * It names no row, so there is nothing to check but the membership the push has already checked. The rows are locked in
 * id order before they are updated, as `assignment.mark_all_seen` does, so two transactions that take several of them
 * can wait for each other but never hold one while waiting for a lower one.
 */
export const notificationMarkAllRead: MutationHandler<'notification.mark_all_read'> = async (_args, context) => {
  const { tx, actor, now } = context;
  const switches = await tx
    .select({ type: notificationPreference.type, in_app: notificationPreference.inApp })
    .from(notificationPreference)
    .where(
      and(eq(notificationPreference.userId, actor.userId), eq(notificationPreference.workspaceId, actor.workspaceId)),
    );
  const hidden = typesWithInAppOff(switches);
  const unread = await tx
    .select({ id: notification.id })
    .from(notification)
    .innerJoin(issue, eq(issue.id, notification.issueId))
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        eq(notification.userId, actor.userId),
        eq(notification.workspaceId, actor.workspaceId),
        isNull(notification.readAt),
        hidden.length > 0 ? notInArray(notification.type, hidden) : undefined,
        projectVisibleTo(actor.userId, issue.projectId),
      ),
    )
    .orderBy(asc(notification.id))
    .for('update', { of: notification });
  if (unread.length === 0) return {};

  // In chunks: the change writer inserts one `change` row per notification in one statement, and a person with more
  // than about 7,000 unread ones would pass Postgres' limit of 65,535 bind parameters and never be able to finish.
  const ids = unread.map((row) => row.id);
  for (let from = 0; from < ids.length; from += MARK_ALL_READ_CHUNK) {
    const chunk = ids.slice(from, from + MARK_ALL_READ_CHUNK);
    await tx.update(notification).set({ readAt: now }).where(inArray(notification.id, chunk));
    await changes.upsert(tx, 'notification', chunk);
  }
  return {};
};

/**
 * The shared part of `issue.subscribe` and `issue.unsubscribe`: the issue visible (`not_found`, so an id says nothing
 * about issues the person can't see), then the person's one row for it set to `subscribed`. The issue row is locked
 * first, as `assignment.mark_seen` does, so a move of the issue is either before this mutation or after it and then
 * carries the row along. A row that already says the same is a no-op that writes nothing. Archived projects are not
 * checked: following an issue is not an edit.
 */
async function setSubscribed(context: MutationContext, issueId: string, subscribed: boolean) {
  const { tx, actor, permissions } = context;
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, issueId)).for('update');
  await permissions.assertCanSeeIssue(tx, actor, issueId);

  const [changed] = await tx
    .insert(issueSubscription)
    .values({ userId: actor.userId, issueId, subscribed })
    .onConflictDoUpdate({
      target: [issueSubscription.userId, issueSubscription.issueId],
      set: { subscribed },
      setWhere: sql`${issueSubscription.subscribed} is distinct from ${subscribed}`,
    })
    .returning({ id: issueSubscription.id });
  if (changed) await changes.upsert(tx, 'issue_subscription', changed.id);
  return {};
}

/** `issue.subscribe`, offline. A manual subscribe: the row says `true`. */
export const issueSubscribe: MutationHandler<'issue.subscribe'> = ({ issue_id }, context) =>
  setSubscribed(context, issue_id, true);

/** `issue.unsubscribe`, offline. A manual unsubscribe: the row says `false`, and it wins over the automatic rules (P7). */
export const issueUnsubscribe: MutationHandler<'issue.unsubscribe'> = ({ issue_id }, context) =>
  setSubscribed(context, issue_id, false);

/**
 * `notification_preference.set`, offline. Sets the in-app and the email switch of one type for the person in the
 * workspace; a switch left out keeps its value, which with no row yet is the default of P11. Values the row already has
 * are a no-op that writes no change.
 */
export const notificationPreferenceSet: MutationHandler<'notification_preference.set'> = async (args, context) => {
  const { tx, actor } = context;
  const values = notificationPreferenceOf(args.type, { in_app: args.in_app, email: args.email });
  const changedBy: SQL[] = [];
  if (args.in_app !== undefined) changedBy.push(sql`${notificationPreference.inApp} is distinct from ${args.in_app}`);
  if (args.email !== undefined) changedBy.push(sql`${notificationPreference.email} is distinct from ${args.email}`);

  const [changed] = await tx
    .insert(notificationPreference)
    .values({
      userId: actor.userId,
      workspaceId: actor.workspaceId,
      type: args.type,
      inApp: values.in_app,
      email: values.email,
    })
    .onConflictDoUpdate({
      target: [notificationPreference.userId, notificationPreference.workspaceId, notificationPreference.type],
      set: {
        ...(args.in_app === undefined ? {} : { inApp: args.in_app }),
        ...(args.email === undefined ? {} : { email: args.email }),
      },
      setWhere: or(...changedBy),
    })
    .returning({ id: notificationPreference.id });
  if (changed) await changes.upsert(tx, 'notification_preference', changed.id);
  return {};
};
