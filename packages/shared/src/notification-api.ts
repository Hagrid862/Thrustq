import { z } from 'zod';
import { personRefSchema } from './issue-api.js';
import { issueStatusSchema } from './issue-status.js';
import { notificationTypeSchema } from './notification.js';
import { timestampSchema, uuidSchema } from './sync/types.js';

// The Inbox for tokens and agents (#439, epic #403): the notifications of the person the token acts as, as plain JSON.
// What the web app's Inbox shows is what these answer with (P7, P8, P11): the person's own notifications, about an issue
// they can see now, whose type has the in-app switch on now. A notification that exists only for the email digest (its
// in-app switch is off) is never listed. Marking read is the sync mutations `notification.mark_read` and
// `notification.mark_all_read`, run by the push service like every other write of the issue API.

/** The most ids one `POST /api/notifications/read` names: the sync push takes at most this many mutations. */
export const NOTIFICATION_API_IDS_MAX = 100;

/** One line of the Inbox. */
export const notificationEntrySchema = z.object({
  id: z.uuid(),
  type: notificationTypeSchema,
  /** The issue it is about, with the key it has now. Only an issue the caller can see is ever named. */
  issue: z.object({ id: z.uuid(), key: z.string(), title: z.string(), status: issueStatusSchema }),
  /** Who did it. No name for someone who has left the workspace. */
  actor: personRefSchema,
  /** For `commented` and `mentioned`: the comment, which `GET /api/issues/{idOrKey}/comments` reads. Null if none. */
  comment_id: z.uuid().nullable(),
  /** Small, per type: `{ from, to }` for `status_changed`. */
  data: z.record(z.string(), z.unknown()),
  /** Null while unread. */
  read_at: timestampSchema.nullable(),
  created_at: timestampSchema,
});
export type NotificationEntry = z.infer<typeof notificationEntrySchema>;

/** Unread first, then read; each group newest first. */
export const notificationPageSchema = z.object({
  items: z.array(notificationEntrySchema),
  /** Send it back as `cursor` for the next page. Null on the last one. */
  next_cursor: z.string().nullable(),
});
export type NotificationPage = z.infer<typeof notificationPageSchema>;

/** `GET /api/notifications/unread`: the unread Inbox items of each workspace the caller is in, for the switcher (#716). */
export const notificationUnreadSchema = z.object({
  workspaces: z.array(z.object({ workspace_id: z.uuid(), unread: z.int().nonnegative() })),
});
export type NotificationUnread = z.infer<typeof notificationUnreadSchema>;

const wholeNumber = z.string().regex(/^[0-9]{1,4}$/, 'Must be a whole number');

/** `GET /api/workspaces/{workspaceId}/notifications`. */
export const notificationListQuerySchema = z.strictObject({
  limit: wholeNumber
    .refine((value) => Number(value) >= 1 && Number(value) <= 100, { message: 'Must be from 1 to 100' })
    .optional(),
  cursor: z.string().min(1).max(512).optional(),
  /** `true` lists the archive instead of the Inbox. */
  archived: z.enum(['true', 'false']).optional(),
  /** `newest` keeps read and unread together by time, as the web app's Inbox does. The default is `unread` first. */
  order: z.enum(['unread', 'newest']).optional(),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

/**
 * `POST /api/notifications/read`: name the notifications (`ids`, at most `NOTIFICATION_API_IDS_MAX`), or send `all: true`
 * with the `workspace_id` to mark every unread Inbox item of the caller in that workspace (a type whose in-app switch is off stays unread, #491).
 */
export const markNotificationsReadBodySchema = z
  .strictObject({
    ids: z.array(uuidSchema).min(1).max(NOTIFICATION_API_IDS_MAX).optional(),
    all: z.literal(true).optional(),
    /** Needed with `all`: a notification belongs to one workspace. */
    workspace_id: uuidSchema.optional(),
  })
  .refine((body) => (body.ids === undefined) !== (body.all === undefined), {
    message: 'Send ids, or all: true, not both and not neither',
    path: ['ids'],
  })
  .refine((body) => body.all === undefined || body.workspace_id !== undefined, {
    message: 'all needs workspace_id',
    path: ['workspace_id'],
  })
  .refine((body) => body.all !== undefined || body.workspace_id === undefined, {
    message: 'workspace_id goes with all',
    path: ['workspace_id'],
  })
  .refine((body) => body.ids === undefined || new Set(body.ids).size === body.ids.length, {
    message: 'Must be unique',
    path: ['ids'],
  });
export type MarkNotificationsReadBody = z.infer<typeof markNotificationsReadBodySchema>;

/** How many notifications this call turned from unread to read. Already read ones, and ones that are not the caller's to touch, count for nothing. */
export const markNotificationsReadResultSchema = z.object({ marked_read: z.int().nonnegative() });
export type MarkNotificationsReadResult = z.infer<typeof markNotificationsReadResultSchema>;
