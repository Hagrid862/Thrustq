import { Body, Controller, Delete, Headers, Param, Put, Res } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import {
  type Deleted,
  type Done,
  deletedSchema,
  doneSchema,
  type NotificationArchivedBody,
  type NotificationParams,
  type NotificationReadBody,
  type NotificationSnoozeBody,
  notificationArchivedBodySchema,
  notificationParamsSchema,
  notificationReadBodySchema,
  notificationSnoozeBodySchema,
} from '@thrustq/shared';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { keyOf } from '../issue-api/issue-api.controller.js';
import { ResourceController, TokenWrite } from './decorators.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites } from './resource-writes.service.js';

/** Snoozing, reading, archiving and removing an item of the caller’s own Inbox (#704, #713). Another person’s is not found. */
@Controller()
@ResourceController()
export class NotificationActionsController {
  constructor(
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
  ) {}

  /** Hides a notification until `until`, after which it is back, unread. `until: null` brings it back now. */
  @Put('notifications/:notificationId/snooze')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: doneSchema })
  async snooze(
    @SignedIn() user: RequestUser,
    @Param({ schema: notificationParamsSchema }) { notificationId }: NotificationParams,
    @Body({ schema: notificationSnoozeBodySchema }) { until }: NotificationSnoozeBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Done> {
    const workspaceId = await this.rows.locate(user, 'notification', notificationId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'notification.snooze', { notification_id: notificationId, until });
    return { id: notificationId };
  }

  /** Marks a notification read or unread. Unread, an archived one is back in the Inbox. */
  @Put('notifications/:notificationId/read')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: doneSchema })
  async read(
    @SignedIn() user: RequestUser,
    @Param({ schema: notificationParamsSchema }) { notificationId }: NotificationParams,
    @Body({ schema: notificationReadBodySchema }) { read }: NotificationReadBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Done> {
    const workspaceId = await this.rows.locate(user, 'notification', notificationId);
    const write = { user, workspaceId, key: keyOf(header), response };
    const name = read ? 'notification.mark_read' : 'notification.mark_unread';
    await this.writes.change(write, name, { notification_id: notificationId });
    return { id: notificationId };
  }

  /** Puts a notification in the archive, read, or takes it back. */
  @Put('notifications/:notificationId/archived')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: doneSchema })
  async archive(
    @SignedIn() user: RequestUser,
    @Param({ schema: notificationParamsSchema }) { notificationId }: NotificationParams,
    @Body({ schema: notificationArchivedBodySchema }) { archived }: NotificationArchivedBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Done> {
    const workspaceId = await this.rows.locate(user, 'notification', notificationId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'notification.set_archived', { notification_id: notificationId, archived });
    return { id: notificationId };
  }

  @Delete('notifications/:notificationId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  remove(
    @SignedIn() user: RequestUser,
    @Param({ schema: notificationParamsSchema }) { notificationId }: NotificationParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    const args = { notification_id: notificationId };
    return this.writes.remove(write, 'notification', notificationId, 'notification.delete', args);
  }
}
