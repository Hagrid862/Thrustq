import { PassThrough } from 'node:stream';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Res,
  StreamableFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import {
  PULL_LINES_TYPE,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  pullRequestSchema,
  pullResponseSchema,
  pushRequestSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import type { Response } from 'express';
import { ActorGuard, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { errorForLog } from '../common/error-for-log.js';
import { ServerBusyException } from '../common/errors.js';
import { captureError } from '../monitoring/monitoring.js';
import { FIRST_SYNC_RETRY_SECONDS, FirstSyncGate, type FirstSyncSend } from './first-sync-gate.js';
import { ProtocolVersionInterceptor } from './protocol-version.interceptor.js';
import { PullService } from './pull.service.js';
import { PullBodyWriter } from './pull-body.js';
import { PushService } from './push.service.js';

/** A first sync whose reader takes nothing for this long is cut off, so it can't keep its answer in memory for ever. */
const SEND_STALL_MS = 60_000;

/** The client closed the connection while its first sync was read: nothing to report. */
class ClientGone extends Error {}

/**
 * Aborts once the answer has gone out or no longer can, also if that is so already. The connection is watched too: a
 * response queued behind another one on it (HTTP pipelining) gets no `close` of its own when the connection drops.
 */
function answerOver(response: Response): AbortSignal {
  const over = new AbortController();
  const { socket } = response.req;
  const end = () => {
    response.off('close', end);
    socket.off('close', end);
    over.abort();
  };
  if (response.closed || socket.destroyed) over.abort();
  else {
    response.once('close', end);
    socket.once('close', end);
  }
  return over.signal;
}

/** The answer on its way out, for the gate: what the network has taken, and how to stop it. */
function sendOf(response: Response, logger: Logger): FirstSyncSend {
  const { socket } = response.req;
  return {
    sent: () => socket.bytesWritten - socket.writableLength,
    cut: () => {
      logger.warn({ requestId: response.locals.requestId, event: 'first_sync_cut' });
      socket.destroy();
    },
  };
}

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
  private readonly logger = new Logger(SyncController.name);

  constructor(
    private readonly pulls: PullService,
    private readonly pushes: PushService,
    private readonly firstSyncs: FirstSyncGate,
  ) {}

  /**
   * Everything that changed since the client's cursor, filtered by what the person can see now, and the new cursor
   * (sync-protocol.md, "Pull"). Protocol outcomes (`reset`, `upgrade_required`) are `200`s told apart by `type`.
   */
  @Post('pull')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: pullResponseSchema })
  @ApiResponse({ status: 400, description: 'The body is not valid, not JSON, or over 4 MB' })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 404, description: 'Not a current member of the workspace' })
  @ApiResponse({
    status: 503,
    description: 'The protocol version is newer than the server, or too many first syncs at once (`Retry-After`)',
  })
  pull(
    @SignedIn() user: RequestUser,
    @Body({ schema: pullRequestSchema }) request: PullRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PullResponse | StreamableFile> {
    if (request.cursor === null) return this.firstSync(user.userId, request, response);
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

  /**
   * A pull with `cursor: null` reads the whole workspace, so only a few run at once (`FirstSyncGate`, #616). The answer
   * is sent while the rows are read, not built as one object (#617): as the JSON of the response, or, for a client that
   * accepts `application/x-ndjson`, one change a line. The database never waits for the client: what it has not taken
   * yet is held here, compressed, and the gate counts it.
   */
  private async firstSync(userId: string, request: PullRequest, response: Response): Promise<StreamableFile> {
    const over = answerOver(response);
    const place = await this.firstSyncs.enter(userId, over);
    const body = new PassThrough();
    const gzip = response.req.acceptsEncodings('gzip') === 'gzip';
    const format = response.req.accepts(['application/json', PULL_LINES_TYPE]) === PULL_LINES_TYPE ? 'ndjson' : 'json';
    const writer = new PullBodyWriter((chunk) => body.write(chunk), { format, gzip });
    const goOn = () => {
      if (over.aborted) throw new ClientGone();
    };
    // Resolves once there is something to answer with. A failure before that is an ordinary error response; after it
    // the status has gone out, so the connection is cut and the client sees an answer that never ended.
    await new Promise<void>((started, failed) => {
      let answering = false;
      this.pulls
        .firstSync(userId, request.workspace_id, {
          head: async (head) => {
            goOn();
            await writer.head(head);
            answering = true;
            started();
          },
          changes: async (changes) => {
            goOn();
            await writer.changes(changes);
          },
        })
        .then(async () => {
          await writer.end();
          body.end();
          place.built(writer.length, sendOf(response, this.logger));
          if (over.aborted) place.done();
          else over.addEventListener('abort', () => place.done(), { once: true });
        })
        .catch((error: unknown) => {
          writer.discard();
          place.done();
          // A client that has gone reads no answer, and leaving is not a fault: `ServerBusyException` isn't reported.
          if (!answering) {
            return failed(error instanceof ClientGone ? new ServerBusyException(FIRST_SYNC_RETRY_SECONDS) : error);
          }
          if (!(error instanceof ClientGone)) {
            this.logger.error({ requestId: response.locals.requestId, error: errorForLog(error) });
            captureError(error, { source: 'sync_pull' });
          }
          response.destroy();
        });
    });
    response.setTimeout(SEND_STALL_MS, () => response.destroy());
    response.setHeader('Vary', 'Accept, Accept-Encoding');
    if (gzip) response.setHeader('Content-Encoding', 'gzip');
    const type = format === 'ndjson' ? PULL_LINES_TYPE : 'application/json';
    return new StreamableFile(body, { type: `${type}; charset=utf-8` });
  }
}
