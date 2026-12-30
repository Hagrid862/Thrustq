import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { type LiveQuery, liveQuerySchema } from '@thrustq/shared';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { Database } from '../database/database.js';
import { PermissionService } from '../permission/permission.service.js';
import { LiveHub } from './live.hub.js';

/** `GET /api/live`: tells a signed-in member when a pull is worth making (sync-protocol.md, Live updates). */
@Controller('live')
export class LiveController {
  constructor(
    private readonly hub: LiveHub,
    private readonly permissions: PermissionService,
    private readonly database: Database,
  ) {}

  @Get()
  @ApiOkResponse({
    description: 'Server-sent events `ready` and `changed`, without data',
    content: { 'text/event-stream': { schema: { type: 'string' } } },
  })
  @ApiResponse({ status: 404, description: 'No such workspace for this person' })
  async watch(
    @SignedIn() user: RequestUser,
    @Query({ schema: liveQuerySchema }) query: LiveQuery,
    @Res() response: Response,
  ): Promise<void> {
    await this.permissions.assertMember(this.database.db, { userId: user.userId, workspaceId: query.workspace_id });
    await this.hub.watch(query.workspace_id, user.userId, response);
  }
}
