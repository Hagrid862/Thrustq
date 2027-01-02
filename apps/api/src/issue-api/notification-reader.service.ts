import { BadRequestException, Injectable } from '@nestjs/common';
import {
  defaultNotificationPreference,
  ISSUE_API_PAGE_DEFAULT,
  type NotificationListQuery,
  type NotificationPage,
  type NotificationUnread,
  notificationTypeSchema,
} from '@thrustq/shared';
import { and, eq, isNotNull, isNull, type SQL, sql } from 'drizzle-orm';
import { type Client, Database, isAnyUuid } from '../database/database.js';
import { issue, notification, notificationPreference, pageNotification, project } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { pageVisibleTo, projectVisibleTo } from '../permission/visibility.js';
import { isTimestampKey } from './cursor-keys.js';
import { keyOf, personRefs } from './issue-views.js';
import { firstRows } from './stretches.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where a page ended: the group (0 unread, 1 read), the last row's `created_at` as the database wrote it, and its id. */
interface Cursor {
  readonly g: 0 | 1;
  readonly t: string;
  readonly id: string;
}

const encodeCursor = (cursor: Cursor): string => Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

/** The cursor `text` stands for, or a 400: opaque to the client, but never trusted, so it can't reach a cast in SQL. */
function decodeCursor(text: string): Cursor {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Partial<Cursor>;
    if (
      (value.g === 0 || value.g === 1) &&
      typeof value.t === 'string' &&
      isTimestampKey(value.t) &&
      typeof value.id === 'string' &&
      UUID.test(value.id)
    ) {
      return { g: value.g, t: value.t, id: value.id };
    }
  } catch {
    // Falls through: not one of ours.
  }
  throw new BadRequestException('The cursor is not valid');
}

/**
 * The person's in-app switch for the type of `notification.type` now: their row in `notification_preference` for that
 * workspace and type, else the shared default of the type (P11). Built from `defaultNotificationPreference`, so a default
 * that changes there changes here.
 */
export function inAppNow(table: typeof notification | typeof pageNotification = notification): SQL {
  const defaults = sql.join(
    notificationTypeSchema.options.map((type) => sql`when ${type} then ${defaultNotificationPreference(type).in_app}`),
    sql` `,
  );
  return sql`coalesce(
    (select p.in_app from ${notificationPreference} as p
      where p.user_id = ${table.userId} and p.workspace_id = ${table.workspaceId} and p.type = ${table.type}),
    case ${table.type} ${defaults} else false end)`;
}

/**
 * What the Inbox shows, as a `where` (P7, P8, P11): the person's own notifications in the workspace, about an issue they
 * can see now (through its current project), whose type has the **in-app** switch on now. A row that was written only for
 * the email digest (in-app off, email on) is not an Inbox item and is never read through here. Shared with the web
 * app's Inbox by rule, not by code: the web filters the local copy of the same rows.
 */
export function inboxWhere(userId: string, workspaceId: string, archived = false): SQL[] {
  return [
    eq(notification.userId, userId),
    eq(notification.workspaceId, workspaceId),
    eq(project.workspaceId, workspaceId),
    projectVisibleTo(userId, project.id),
    isNull(issue.deletedAt),
    inAppNow(),
    // A snoozed one is not in the Inbox until its time (#704), and an archived one is out of it.
    notSnoozedNow(),
    archived ? isNotNull(notification.archivedAt) : isNull(notification.archivedAt),
  ];
}

/** By the database's clock: the reader is not a mutation, so it has no `now` of its own. */
const notSnoozedNow = (): SQL => sql`(${notification.snoozedUntil} is null or ${notification.snoozedUntil} <= now())`;

/** Reads the Inbox for the HTTP endpoints (#439). */
@Injectable()
export class NotificationReader {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /**
   * `GET /api/workspaces/{workspaceId}/notifications`: unread first, then read, each newest first, paged by an opaque
   * cursor. With `order=newest` read and unread stay together,
   * newest first. With `archived=true` the archive is listed instead, by the same rules. 404 when the caller is not a current member of the workspace.
   *
   * The cursor says where the last row was, so a notification marked read between two pages can show once more or be
   * missed: read the pages in one go, or list again.
   */
  list(userId: string, workspaceId: string, query: NotificationListQuery): Promise<NotificationPage> {
    const actor: Actor = { userId, workspaceId };
    const limit = query.limit === undefined ? ISSUE_API_PAGE_DEFAULT : Number(query.limit);
    return this.database.snapshot(async (tx) => {
      await this.permissions.assertMember(tx, actor);
      // The order is unread first, then read, each newest first: `notification_inbox_idx` read backwards.
      const unread = sql`(${notification.readAt} is null)`;
      // `not (read_at is null)` would be rewritten to `is not null`, which is not the index's expression.
      const read = sql`${unread} <= false`;
      const newest = query.order === 'newest';
      // By time alone there are still two stretches, merged below, so each is read off the same index.
      let stretches: SQL[][] = newest ? [[unread], [read]] : [[]];
      if (query.cursor !== undefined) {
        const cursor = decodeCursor(query.cursor);
        const older = sql`(${notification.createdAt}, ${notification.id}) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`;
        if (newest)
          stretches = [
            [unread, older],
            [read, older],
          ];
        else stretches = cursor.g === 0 ? [[unread, older], [read]] : [[read, older]];
      }
      const where = inboxWhere(userId, workspaceId, query.archived === 'true');
      const readStretch = (stretch: SQL[], take: number) =>
        tx
          .select({
            id: notification.id,
            type: notification.type,
            issueId: issue.id,
            number: issue.number,
            prefix: project.prefix,
            title: issue.title,
            status: issue.status,
            actorId: notification.actorId,
            commentId: notification.commentId,
            data: notification.data,
            readAt: notification.readAt,
            createdAt: notification.createdAt,
            createdText: sql<string>`${notification.createdAt}::text`,
          })
          .from(notification)
          .innerJoin(issue, eq(issue.id, notification.issueId))
          .innerJoin(project, eq(project.id, issue.projectId))
          .where(and(...where, ...stretch))
          .orderBy(sql`${unread} desc`, sql`${notification.createdAt} desc`, sql`${notification.id} desc`)
          .limit(take);
      let rows: Awaited<ReturnType<typeof readStretch>>;
      if (newest) {
        const found: typeof rows = [];
        for (const stretch of stretches) found.push(...(await readStretch(stretch, limit + 1)));
        // The text keeps the microseconds a `Date` drops.
        rows = found.sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() ||
            (a.createdText < b.createdText ? 1 : a.createdText > b.createdText ? -1 : a.id < b.id ? 1 : -1),
        );
      } else {
        rows = await firstRows(stretches, limit + 1, readStretch);
      }
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const people = await personRefs(
        tx,
        workspaceId,
        page.map((row) => row.actorId),
      );
      return {
        items: page.map((row) => ({
          id: row.id,
          type: row.type,
          issue: { id: row.issueId, key: keyOf(row.prefix, row.number), title: row.title, status: row.status },
          actor: people.get(row.actorId) ?? { id: row.actorId, name: null },
          comment_id: row.commentId,
          data: row.data,
          read_at: row.readAt?.toISOString() ?? null,
          created_at: row.createdAt.toISOString(),
        })),
        next_cursor:
          rows.length > limit && last
            ? encodeCursor({ g: last.readAt === null ? 0 : 1, t: last.createdText, id: last.id })
            : null,
      };
    });
  }

  /**
   * Which of `ids` are the caller's own, still unread and in a workspace they are a current member of, with the
   * workspace of each. An id that is someone else's, missing or already read is left out, so the answer says nothing about
   * it. Whether the issue is visible is the mutation's check, not this one.
   */
  async unreadOwn(userId: string, ids: readonly string[]): Promise<{ id: string; workspaceId: string }[]> {
    return this.database.db
      .select({ id: notification.id, workspaceId: notification.workspaceId })
      .from(notification)
      .where(and(eq(notification.userId, userId), isNull(notification.readAt), isAnyUuid(notification.id, ids)));
  }

  /** The unread Inbox items of each workspace the person is in (#716), counted as `countMarkAll` counts them. */
  unreadByWorkspace(userId: string): Promise<NotificationUnread> {
    return this.database.snapshot(async (tx) => {
      const workspaces: NotificationUnread['workspaces'] = [];
      for (const workspaceId of await this.permissions.currentWorkspaceIds(tx, userId)) {
        workspaces.push({ workspace_id: workspaceId, unread: await this.countMarkAll(tx, userId, workspaceId) });
      }
      return { workspaces };
    });
  }

  /**
   * How many notifications `notification.mark_all_read` would mark now: the caller's unread ones about issues, documents
   * and initiatives they see whose type has the in-app switch on (the Inbox items, #491; a row kept for the email digest
   * alone is left unread).
   */
  async countMarkAll(client: Client, userId: string, workspaceId: string): Promise<number> {
    const [row] = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(notification)
      .innerJoin(issue, eq(issue.id, notification.issueId))
      .where(
        and(
          eq(notification.userId, userId),
          eq(notification.workspaceId, workspaceId),
          isNull(notification.readAt),
          projectVisibleTo(userId, issue.projectId),
          isNull(issue.deletedAt),
          inAppNow(),
          notSnoozedNow(),
          isNull(notification.archivedAt),
        ),
      );
    // Documents and initiatives (#810): the list of this API holds issues alone, the count is the app's.
    const [pages] = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(pageNotification)
      .where(
        and(
          eq(pageNotification.userId, userId),
          eq(pageNotification.workspaceId, workspaceId),
          isNull(pageNotification.readAt),
          pageVisibleTo(userId, workspaceId, {
            initiativeId: pageNotification.initiativeId,
            documentId: pageNotification.documentId,
          }),
          inAppNow(pageNotification),
          sql`(${pageNotification.snoozedUntil} is null or ${pageNotification.snoozedUntil} <= now())`,
          isNull(pageNotification.archivedAt),
        ),
      );
    return (row?.count ?? 0) + (pages?.count ?? 0);
  }
}
