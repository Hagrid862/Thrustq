import { notificationPreferenceOf, typesWithInAppOff } from '@thrustq/shared';
import { and, asc, eq, inArray, isNotNull, isNull, lte, notInArray, or, type SQL, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import {
  document,
  issue,
  issueReminder,
  issueSubscription,
  notification,
  notificationPreference,
  pageNotification,
  project,
} from '../../database/schema.js';
import { pageVisibleTo, projectVisibleTo } from '../../permission/visibility.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';

// Notifications (#431; P7 to P11; data-model.md "notification", sync-protocol.md decision 50): what a person does with
// their own Inbox, their own subscriptions and their own switches. The notifications themselves are written by the
// server, not here (#434). Every row is in its owner's user scope, so each change reaches that person's devices only.
// None of these writes Activity: a notification is not issue data, and the issue's `updated_at` doesn't change.
//
// A notification about an initiative or a document (#810) is a row of `page_notification`; to the person it is a
// notification like any other, so the same mutations take its id.
//
// "Own rows only": a notification of another person looks exactly like one that doesn't exist (`not_found`), and so
// does one about an issue the person can't see (P8). None of them checks the archived state of the project: reading
// the Inbox is not an edit, as with "mark as seen".

/** Notifications `notification.mark_all_read`, `.archive_all` and `.delete_all` write and log per statement. */
const ALL_CHUNK = 5000;

/** Not snoozed at `now`: the Inbox leaves a snoozed one out (#704). */
export const notSnoozed = (now: Date, table: typeof notification | typeof pageNotification = notification): SQL =>
  or(isNull(table.snoozedUntil), lte(table.snoozedUntil, now)) as SQL;

type NotificationEntity = 'notification' | 'page_notification';

/** Sets the read state or the snooze of rows of one of the two tables, and records their change. */
async function setNotifications(
  tx: Transaction,
  entity: NotificationEntity,
  ids: readonly string[],
  values: { readAt?: Date | SQL<Date> | null; snoozedUntil?: Date | null; archivedAt?: Date | null },
): Promise<void> {
  if (entity === 'notification') {
    await tx.update(notification).set(values).where(inArray(notification.id, ids));
  } else {
    await tx.update(pageNotification).set(values).where(inArray(pageNotification.id, ids));
  }
  await changes.upsert(tx, entity, ids);
}

/**
 * The person's own notification, locked after its issue row (the order `issue.move` and `assignment.mark_seen` use, so a
 * move is either before this mutation, and the issue's project is already the new one, or after it). `not_found` for a
 * notification that doesn't exist, belongs to someone else, is in another workspace, or is about an issue, initiative or
 * document the person can't see: one answer for all, so an id says nothing about other people's notifications or hidden
 * things.
 */
async function lockVisibleOwnNotification(context: MutationContext, notificationId: string) {
  const { tx, actor, permissions } = context;
  const own = and(
    eq(notification.id, notificationId),
    eq(notification.userId, actor.userId),
    eq(notification.workspaceId, actor.workspaceId),
  );
  const [named] = await tx.select({ issueId: notification.issueId }).from(notification).where(own);
  if (!named) return lockVisibleOwnPageNotification(context, notificationId);

  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, named.issueId)).for('update');
  await permissions.assertCanSeeIssue(tx, actor, named.issueId);
  const [row] = await tx.select().from(notification).where(own).for('update');
  if (!row) throw new MutationRejection('not_found', 'Not found');
  return { entity: 'notification' as NotificationEntity, row };
}

const ownPage = ({ actor }: MutationContext, notificationId: string) =>
  and(
    eq(pageNotification.id, notificationId),
    eq(pageNotification.userId, actor.userId),
    eq(pageNotification.workspaceId, actor.workspaceId),
  );

/** `lockVisibleOwnNotification` of a row about an initiative or a document, its document locked first. */
async function lockVisibleOwnPageNotification(context: MutationContext, notificationId: string) {
  const { tx, actor } = context;
  const own = ownPage(context, notificationId);
  const [named] = await tx.select({ documentId: pageNotification.documentId }).from(pageNotification).where(own);
  if (!named) throw new MutationRejection('not_found', 'Not found');
  if (named.documentId !== null) {
    await tx.select({ id: document.id }).from(document).where(eq(document.id, named.documentId)).for('share');
  }
  const [row] = await tx
    .select()
    .from(pageNotification)
    .where(
      and(
        own,
        pageVisibleTo(actor.userId, actor.workspaceId, {
          initiativeId: pageNotification.initiativeId,
          documentId: pageNotification.documentId,
        }),
      ),
    )
    .for('update');
  if (!row) throw new MutationRejection('not_found', 'Not found');
  return { entity: 'page_notification' as NotificationEntity, row };
}

/**
 * `notification.mark_read`, offline. Sets `read_at` of the person's own unread notification. One that is read already is
 * a no-op that writes nothing.
 */
export const notificationMarkRead: MutationHandler<'notification.mark_read'> = async (args, context) => {
  const { entity, row } = await lockVisibleOwnNotification(context, args.notification_id);
  if (row.readAt !== null) return {};
  await setNotifications(context.tx, entity, [row.id], { readAt: context.now });
  return {};
};

/** `notification.mark_unread`, offline. Clears `read_at` of the person's own read notification; an unread one is a no-op. */
export const notificationMarkUnread: MutationHandler<'notification.mark_unread'> = async (args, context) => {
  const { entity, row } = await lockVisibleOwnNotification(context, args.notification_id);
  if (row.readAt === null) return {};
  // Unread, it is back in the Inbox: the archive holds only what was dealt with.
  await setNotifications(context.tx, entity, [row.id], { readAt: null, archivedAt: null });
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
  const { tx, now } = context;
  const unread = await lockInbox(context, isNull(notification.readAt));
  const pages = await lockPageInbox(context, isNull(pageNotification.readAt));

  // In chunks: the `update` binds one parameter per id, and Postgres takes at most 65,535 in a statement.
  for (const [entity, rows] of [
    ['notification', unread],
    ['page_notification', pages],
  ] as const) {
    const ids = rows.map((row) => row.id);
    for (let from = 0; from < ids.length; from += ALL_CHUNK) {
      await setNotifications(tx, entity, ids.slice(from, from + ALL_CHUNK), { readAt: now });
    }
  }
  return {};
};

/** The types whose in-app switch the person has off. */
async function hiddenTypes({ tx, actor }: MutationContext) {
  const switches = await tx
    .select({ type: notificationPreference.type, in_app: notificationPreference.inApp })
    .from(notificationPreference)
    .where(
      and(eq(notificationPreference.userId, actor.userId), eq(notificationPreference.workspaceId, actor.workspaceId)),
    );
  return typesWithInAppOff(switches);
}

/** `lockInbox` of the notifications about initiatives and documents, the subject visible. */
async function lockPageInbox(context: MutationContext, also?: SQL) {
  const { tx, actor, now, madeAt = now } = context;
  const hidden = await hiddenTypes(context);
  return tx
    .select()
    .from(pageNotification)
    .where(
      and(
        eq(pageNotification.userId, actor.userId),
        eq(pageNotification.workspaceId, actor.workspaceId),
        hidden.length > 0 ? notInArray(pageNotification.type, hidden) : undefined,
        pageVisibleTo(actor.userId, actor.workspaceId, {
          initiativeId: pageNotification.initiativeId,
          documentId: pageNotification.documentId,
        }),
        notSnoozed(madeAt, pageNotification),
        isNull(pageNotification.archivedAt),
        also,
      ),
    )
    .orderBy(asc(pageNotification.id))
    .for('update');
}

/**
 * The person's notifications of this workspace that the Inbox shows and match `also`, locked in id order: the issue
 * visible, the type's in-app switch on, not archived, and not snoozed when the change was made. One whose snooze ended while the change
 * was queued was not on screen, so it stays unread and is not deleted, as the client's optimistic change left it.
 */
async function lockInbox(context: MutationContext, also?: SQL) {
  const { tx, actor, now, madeAt = now } = context;
  const hidden = await hiddenTypes(context);
  return tx
    .select({ id: notification.id, issueId: notification.issueId, userId: notification.userId })
    .from(notification)
    .innerJoin(issue, eq(issue.id, notification.issueId))
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        eq(notification.userId, actor.userId),
        eq(notification.workspaceId, actor.workspaceId),
        isNull(issue.deletedAt),
        hidden.length > 0 ? notInArray(notification.type, hidden) : undefined,
        projectVisibleTo(actor.userId, issue.projectId),
        notSnoozed(madeAt),
        isNull(notification.archivedAt),
        also,
      ),
    )
    .orderBy(asc(notification.id))
    .for('update', { of: notification });
}

/**
 * `notification.snooze`, offline (#704). Hides the person's own notification until `until`; it comes back unread.
 * `until: null` brings it back now and leaves the read state. The same value again is a no-op.
 */
export const notificationSnooze: MutationHandler<'notification.snooze'> = async (args, context) => {
  const { entity, row } = await lockVisibleOwnNotification(context, args.notification_id);
  const snoozedUntil = args.until === null ? null : new Date(args.until);
  const readAt = snoozedUntil === null ? row.readAt : null;
  // A snoozed one is to come back, so it leaves the archive.
  const archivedAt = snoozedUntil === null ? row.archivedAt : null;
  if (
    row.snoozedUntil?.getTime() === snoozedUntil?.getTime() &&
    row.readAt === readAt &&
    row.archivedAt === archivedAt
  ) {
    return {};
  }
  await setNotifications(context.tx, entity, [row.id], { snoozedUntil, readAt, archivedAt });
  return {};
};

/**
 * `notification.set_archived`, offline. Puts the person's own notification in the archive, read and no longer snoozed,
 * or takes it back. The same value again is a no-op.
 */
export const notificationSetArchived: MutationHandler<'notification.set_archived'> = async (args, context) => {
  const { entity, row } = await lockVisibleOwnNotification(context, args.notification_id);
  if ((row.archivedAt !== null) === args.archived) return {};
  await setNotifications(
    context.tx,
    entity,
    [row.id],
    args.archived
      ? { archivedAt: context.now, readAt: row.readAt ?? context.now, snoozedUntil: null }
      : { archivedAt: null },
  );
  return {};
};

/** The rows of the Inbox up to the newest one the person saw (`before`), all of them or only the read ones. */
async function lockShownUpTo(context: MutationContext, { before, read_only }: { before: string; read_only: boolean }) {
  // The wire has milliseconds; the column has more.
  const seen = (table: typeof notification | typeof pageNotification) =>
    and(
      sql`date_trunc('milliseconds', ${table.createdAt}) <= ${before}::timestamptz`,
      read_only ? isNotNull(table.readAt) : undefined,
    );
  return {
    rows: await lockInbox(context, seen(notification)),
    pages: await lockPageInbox(context, seen(pageNotification)),
  };
}

/** `notification.archive_all`, offline: what `delete_all` would delete goes to the archive. None left is a no-op. */
export const notificationArchiveAll: MutationHandler<'notification.archive_all'> = async (args, context) => {
  const { tx, now } = context;
  const { rows, pages } = await lockShownUpTo(context, args);
  const values = { archivedAt: now, readAt: sql<Date>`coalesce(read_at, ${now.toISOString()}::timestamptz)` };
  for (const [entity, found] of [
    ['notification', rows],
    ['page_notification', pages],
  ] as const) {
    const ids = found.map((row) => row.id);
    for (let from = 0; from < ids.length; from += ALL_CHUNK) {
      await setNotifications(tx, entity, ids.slice(from, from + ALL_CHUNK), values);
    }
  }
  return {};
};

/**
 * `notification.delete`, offline (#704). Removes the person's own notification. One that is not there (deleted by
 * another device, or not theirs: the answer can't tell) is a no-op; one about an issue they can't see is `not_found`.
 */
export const notificationDelete: MutationHandler<'notification.delete'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const own = and(
    eq(notification.id, args.notification_id),
    eq(notification.userId, actor.userId),
    eq(notification.workspaceId, actor.workspaceId),
  );
  const [named] = await tx.select({ issueId: notification.issueId }).from(notification).where(own);
  if (!named) {
    const page = ownPage(context, args.notification_id);
    const [there] = await tx.select({ id: pageNotification.id }).from(pageNotification).where(page);
    if (!there) return {};
    await lockVisibleOwnPageNotification(context, args.notification_id);
    const removed = await tx.delete(pageNotification).where(page).returning();
    if (removed.length > 0) await changes.delete(tx, 'page_notification', removed);
    return {};
  }
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, named.issueId)).for('update');
  await permissions.assertCanSeeIssue(tx, actor, named.issueId);
  const removed = await tx.delete(notification).where(own).returning();
  if (removed.length > 0) await changes.delete(tx, 'notification', removed);
  return {};
};

/**
 * `notification.delete_all`, offline (#704): what the Inbox shows, up to the newest notification the person saw
 * (`before`), all of it or only what is read. None left is a no-op.
 */
export const notificationDeleteAll: MutationHandler<'notification.delete_all'> = async (args, context) => {
  const { tx } = context;
  const { rows, pages } = await lockShownUpTo(context, args);
  for (let from = 0; from < rows.length; from += ALL_CHUNK) {
    const chunk = rows.slice(from, from + ALL_CHUNK);
    const ids = chunk.map((row) => row.id);
    await tx.delete(notification).where(inArray(notification.id, ids));
    await changes.delete(tx, 'notification', chunk);
  }
  for (let from = 0; from < pages.length; from += ALL_CHUNK) {
    const chunk = pages.slice(from, from + ALL_CHUNK);
    const ids = chunk.map((row) => row.id);
    await tx.delete(pageNotification).where(inArray(pageNotification.id, ids));
    await changes.delete(tx, 'page_notification', chunk);
  }
  return {};
};

/**
 * `issue.set_reminder`, offline (#704): the person's one reminder on an issue they see, or none (`null`). The same
 * time again, and removing what isn't there, are no-ops. Archived projects are not checked: a reminder is not an edit.
 */
export const issueSetReminder: MutationHandler<'issue.set_reminder'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, args.issue_id)).for('update');
  await permissions.assertCanSeeIssue(tx, actor, args.issue_id);
  const own = and(eq(issueReminder.userId, actor.userId), eq(issueReminder.issueId, args.issue_id));
  if (args.remind_at === null) {
    const removed = await tx.delete(issueReminder).where(own).returning();
    if (removed.length > 0) await changes.delete(tx, 'issue_reminder', removed);
    return {};
  }
  const remindAt = new Date(args.remind_at);
  const [changed] = await tx
    .insert(issueReminder)
    .values({ workspaceId: actor.workspaceId, userId: actor.userId, issueId: args.issue_id, remindAt })
    .onConflictDoUpdate({
      target: [issueReminder.userId, issueReminder.issueId],
      set: { remindAt },
      setWhere: sql`${issueReminder.remindAt} is distinct from ${args.remind_at}::timestamptz`,
    })
    .returning({ id: issueReminder.id });
  if (changed) await changes.upsert(tx, 'issue_reminder', changed.id);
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
