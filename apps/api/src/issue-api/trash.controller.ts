import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type TrashPage,
  type TrashPurge,
  type TrashPurgeBody,
  type TrashQuery,
  trashPageSchema,
  trashPurgeBodySchema,
  trashPurgeSchema,
  trashQuerySchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { assertReaches } from '../resource-api/reach.js';
import { IssueReader } from './issue-reader.service.js';
import { TrashPurger } from './trash-purger.service.js';

/**
 * The trash: the one place deleted issues are still listed. An API token may list it (#713); emptying it is for a
 * browser session only.
 */
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiNotFoundResponse({ description: 'Not found, or not something the caller may see: both answer alike' })
export class TrashController {
  constructor(
    private readonly reader: IssueReader,
    private readonly purger: TrashPurger,
  ) {}

  /** The deleted issues the caller can still restore, the last deleted first. */
  @Get('workspaces/:workspaceId/trash')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: trashPageSchema })
  list(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Query({ schema: trashQuerySchema }) query: TrashQuery,
  ): Promise<TrashPage> {
    assertReaches(user, params.workspaceId);
    return this.reader.trash(user.userId, params.workspaceId, query);
  }

  /** Removes deleted issues for good, before their 30 days are over. Owners only; it can't be undone. */
  @Post('workspaces/:workspaceId/trash/purge')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: trashPurgeSchema })
  @ApiForbiddenResponse({ description: 'Only an owner may empty the trash' })
  purge(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Body({ schema: trashPurgeBodySchema }) body: TrashPurgeBody,
  ): Promise<TrashPurge> {
    return this.purger.purge(user.userId, params.workspaceId, body);
  }
}
