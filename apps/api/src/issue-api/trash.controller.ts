import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type TrashPage,
  type TrashQuery,
  trashPageSchema,
  trashQuerySchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { IssueReader } from './issue-reader.service.js';

/** The trash, for the web app: the one place deleted issues are still listed. Session only, no API token. */
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiNotFoundResponse({ description: 'Not found, or not something the caller may see: both answer alike' })
export class TrashController {
  constructor(private readonly reader: IssueReader) {}

  /** The deleted issues the caller can still restore, the last deleted first. */
  @Get('workspaces/:workspaceId/trash')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: trashPageSchema })
  list(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Query({ schema: trashQuerySchema }) query: TrashQuery,
  ): Promise<TrashPage> {
    return this.reader.trash(user.userId, params.workspaceId, query);
  }
}
