import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type MarkNotificationsReadBody,
  type MarkNotificationsReadResult,
  markNotificationsReadBodySchema,
  markNotificationsReadResultSchema,
  type NotificationListQuery,
  type NotificationPage,
  type NotificationUnread,
  notificationListQuerySchema,
  notificationPageSchema,
  notificationUnreadSchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { NotificationReader } from './notification-reader.service.js';
import { NotificationWriter } from './notification-writer.service.js';

/**
 * The Inbox for API tokens and agents (#439, epic #403): list the caller's notifications and mark them read. It lists
 * what the web app's Inbox shows and nothing else (P7, P8, P11): the person's own, about an issue they can see now, of a
 * type whose in-app switch is on now. Reading is open to any token, marking read to a `read_write` token. The session
 * cookie works too. See `docs/guides/api.md`. The unread counts across workspaces are for the browser alone.
 */
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in, or the token is unknown, revoked or expired' })
export class NotificationApiController {
  constructor(
    private readonly reader: NotificationReader,
    private readonly writer: NotificationWriter,
  ) {}

  /**
   * The caller's Inbox in a workspace: unread first, then read, each newest first, a page at a time. Only what the Inbox
   * shows: a notification about an issue the caller can't see, and one of a type whose in-app switch is off, is not
   * listed (the second kind exists for the email digest only).
   */
  @Get('workspaces/:workspaceId/notifications')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: notificationPageSchema })
  @ApiBadRequestResponse({ description: 'The limit or the cursor is not valid' })
  @ApiNotFoundResponse({ description: 'No such workspace, or the caller is not a current member of it' })
  list(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Query({ schema: notificationListQuerySchema }) query: NotificationListQuery,
  ): Promise<NotificationPage> {
    return this.reader.list(user.userId, params.workspaceId, query);
  }

  /**
   * How many unread Inbox items the caller has in each of their workspaces, for the workspace switcher (#716). Browser
   * session only: an API token is for one workspace.
   */
  @Get('notifications/unread')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: notificationUnreadSchema })
  unread(@SignedIn() user: RequestUser): Promise<NotificationUnread> {
    return this.reader.unreadByWorkspace(user.userId);
  }

  /**
   * Marks notifications read (`notification.mark_read`): the `ids` named, or, with `all: true` and a `workspace_id`,
   * every unread notification of the caller that the Inbox shows in that workspace (`notification.mark_all_read`: a
   * type whose in-app switch is off stays unread, #491). A notification that is not
   * the caller's, does not exist or is about an issue they can't see is skipped and counts for nothing: the answer is the
   * same as for one that does not exist. Marking one that is read is fine.
   */
  @Post('notifications/read')
  @AllowApiToken('read_write')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: markNotificationsReadResultSchema })
  @ApiBadRequestResponse({ description: 'The body is not valid' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiNotFoundResponse({ description: 'With `all`: no such workspace, or the caller is not a current member of it' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  markRead(
    @SignedIn() user: RequestUser,
    @Body({ schema: markNotificationsReadBodySchema }) body: MarkNotificationsReadBody,
  ): Promise<MarkNotificationsReadResult> {
    return this.writer.markRead(user, body);
  }
}
