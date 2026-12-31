import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  type MarkNotificationsReadBody,
  markNotificationsReadBodySchema,
  markNotificationsReadResultSchema,
  NOTIFICATION_API_IDS_MAX,
  type NotificationEntry,
  notificationPageSchema,
  uuidSchema,
} from '@thrustq/shared';
import { z } from 'zod';
import type { Context } from '../context.js';
import type { Links } from '../shape.js';
import { DEFAULT_LIMIT, defineTool, MAX_LIMIT, READ_ONLY, type ToolSetup, WRITE_IDEMPOTENT } from './helpers.js';
import { checked } from './write.js';

// The Inbox (#439): list the notifications of the person the token acts as, and mark them read. Only what the web app's
// Inbox shows is listed (P7, P8, P11): about an issue you can see, of a type whose in-app switch is on.

/** One line of the Inbox as an agent needs it: why, which issue (with its URL), who did it, and whether it is read. */
function describeNotification(entry: NotificationEntry, links: Links) {
  return {
    id: entry.id,
    type: entry.type,
    issue: {
      key: entry.issue.key,
      title: entry.issue.title,
      status: entry.issue.status,
      url: links.issueUrl(entry.issue.key),
    },
    by: { id: entry.actor.id, name: entry.actor.name },
    comment_id: entry.comment_id,
    data: entry.data,
    read: entry.read_at !== null,
    read_at: entry.read_at,
    created_at: entry.created_at,
  };
}

export function registerNotificationReadTools(server: McpServer, ctx: Context, setup: ToolSetup): void {
  defineTool(
    server,
    setup,
    'list_notifications',
    {
      title: 'List your notifications',
      description:
        'List your Inbox: the notifications about issues that were assigned to you, mention you, have new comments or replies, reactions to what you wrote, changed status, reminders, due dates or a pull request that was merged, closed or reviewed, unread first, then read, each newest first. ' +
        'It lists what the Inbox shows (about issues you can see, in-app switch on) and nothing else: a notification about an issue you can no longer see is never listed, and neither is one of a type whose in-app switch you turned off (email-only notifications are not inbox items). ' +
        'Each has the type, the issue (key, title, status, URL), who did it, `read` and, for a comment, its comment_id (list_comments has the text). ' +
        'If a notification is marked read while you read the pages, the next page can repeat or miss one: read the pages in one go. Pass next_cursor as cursor for more; mark_notifications_read marks them read.',
      inputSchema: {
        limit: z
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .optional()
          .describe(`How many to return, 1 to ${MAX_LIMIT} (default ${DEFAULT_LIMIT})`),
        cursor: z.string().min(1).max(512).optional().describe('next_cursor of the previous answer, for the next page'),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const links = await ctx.links();
      const page = await ctx.api.get(`/api/workspaces/${workspaceId}/notifications`, notificationPageSchema, {
        limit: args.limit ?? DEFAULT_LIMIT,
        cursor: args.cursor,
      });
      return { items: page.items.map((entry) => describeNotification(entry, links)), next_cursor: page.next_cursor };
    },
  );
}

export function registerNotificationWriteTools(server: McpServer, ctx: Context, setup: ToolSetup): void {
  defineTool(
    server,
    setup,
    'mark_notifications_read',
    {
      title: 'Mark notifications as read',
      description:
        `Mark notifications read: the ids you name (from list_notifications, at most ${NOTIFICATION_API_IDS_MAX}), or all: true for every unread notification of yours in the workspace. ` +
        'Answers marked_read, how many were unread and are read now. An id that is not yours, does not exist or is about an issue you can not see counts for nothing, and is answered like one that does not exist. ' +
        'all: true marks the unread Inbox items, the ones list_notifications shows: a notification of a type whose in-app switch is off is not shown and stays unread, as with the notification.mark_all_read mutation. Marking one that is read changes nothing.',
      inputSchema: {
        ids: z
          .array(uuidSchema)
          .min(1)
          .max(NOTIFICATION_API_IDS_MAX)
          .optional()
          .describe('Notification ids from list_notifications'),
        all: z
          .literal(true)
          .optional()
          .describe('Mark every unread Inbox item of yours in the workspace read (not the email-only ones)'),
      },
      annotations: WRITE_IDEMPOTENT,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const body = checked<MarkNotificationsReadBody>(markNotificationsReadBodySchema, {
        ids: args.ids,
        all: args.all,
        workspace_id: args.all ? workspaceId : undefined,
      });
      return ctx.api.send('POST', '/api/notifications/read', markNotificationsReadResultSchema, { body });
    },
  );
}
