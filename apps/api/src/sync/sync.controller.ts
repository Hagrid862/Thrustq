import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import {
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  pullRequestSchema,
  pullResponseSchema,
  pushRequestSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { ActorGuard, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { Reads } from '../actor/token-scope.guard.js';
import { ProtocolVersionInterceptor } from './protocol-version.interceptor.js';
import { PullService } from './pull.service.js';
import { PushService } from './push.service.js';

/**
 * The sync protocol's endpoints (sync-protocol.md). Before anything here, the body parser answers `400` to a body that
 * isn't JSON or is over 4 MB (`configureApp`), even without a session. Then the checks of "Every request", in order:
 */
@Controller('sync')
// 1. a signed-in person, else 401;
@UseGuards(ActorGuard)
// 2–3. the protocol version, else 400, `upgrade_required` or 503;
@UseInterceptors(ProtocolVersionInterceptor)
// 4. the body schema (the validation pipe), else 400; 5. membership, in the service, else 404.
export class SyncController {
  constructor(
    private readonly pulls: PullService,
    private readonly pushes: PushService,
  ) {}

  /**
   * Everything that changed since the client's cursor, filtered by what the person can see now, and the new cursor
   * (sync-protocol.md, "Pull"). Protocol outcomes (`reset`, `upgrade_required`) are `200`s told apart by `type`.
   */
  @Post('pull')
  // A POST that only reads: a token with `read` scope may use it.
  @Reads()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: pullResponseSchema })
  @ApiResponse({ status: 400, description: 'The body is not valid, not JSON, or over 4 MB' })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 404, description: 'Not a current member of the workspace' })
  @ApiResponse({ status: 503, description: 'The protocol version is newer than the server' })
  pull(
    @SignedIn() user: RequestUser,
    @Body({ schema: pullRequestSchema }) request: PullRequest,
  ): Promise<PullResponse> {
    return this.pulls.pull(user.userId, request);
  }

  /** An ordered batch of named mutations, each applied once in its own transaction (sync-protocol.md, "Push"). */
  @Post('push')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: pushResponseSchema })
  @ApiResponse({ status: 400, description: 'The body is not valid, not JSON, or over 4 MB' })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 404, description: 'Not a current member of the workspace' })
  @ApiResponse({ status: 409, description: 'The client has results stored for another person' })
  @ApiResponse({ status: 503, description: 'The protocol version is newer than the server' })
  async push(
    @SignedIn() user: RequestUser,
    @Body({ schema: pushRequestSchema }) request: PushRequest,
  ): Promise<PushResponse> {
    return { type: 'results', results: await this.pushes.push(user.userId, request) };
  }
}
