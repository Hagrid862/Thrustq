import { createGunzip } from 'node:zlib';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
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
  SYNC_USER_HEADER,
} from '@thrustq/shared';
import type { Response } from 'express';
import { ActorGuard, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { errorForLog } from '../common/error-for-log.js';
import { ServerBusyException } from '../common/errors.js';
import { captureError } from '../monitoring/monitoring.js';
import { AnswerSpool } from './answer-spool.js';
import { FIRST_SYNC_RETRY_SECONDS, FirstSyncGate, type FirstSyncPlace } from './first-sync-gate.js';
import { ProtocolVersionInterceptor } from './protocol-version.interceptor.js';
import { PullService } from './pull.service.js';
import { type PullBodyFormat, PullBodyWriter } from './pull-body.js';
import { PushService } from './push.service.js';
import { SyncUserGuard } from './sync-user.guard.js';

/** A large answer whose reader takes nothing for this long is cut off, so it can't wait for them for ever. */
const SEND_STALL_MS = 60_000;

/** A held answer says this often that it is still coming: well within the 30 s the web's proxy waits (`pad`). */
const HELD_PAD_MS = 10_000;

/** The longest an answer is held for its turn. */
const HELD_WAIT_SECONDS = 10 * 60;

/** Requests of one person that may be held at once; the next is told to come back like any other. */
const HELD_PER_PERSON = 4;

/** The changes of a large pull are written this many at a time. */
const CHANGES_AT_ONCE = 1000;

/** The client closed the connection while its large pull was read: nothing to report. */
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

/** Runs `then` when the answer is over, at once if it is already. */
function afterAnswer(over: AbortSignal, then: () => void): void {
  if (over.aborted) then();
  else over.addEventListener('abort', then, { once: true });
}

/**
 * A web build from before first syncs took turns shows a `503` as a failure to load (#629). It is told apart by what it
 * does not send: every later build names its person, and asks for a first sync as lines.
 */
function isEarlierBuild({ req }: Response): boolean {
  return req.get(SYNC_USER_HEADER) === undefined && !req.get('accept')?.includes(PULL_LINES_TYPE);
}

/** Writes the answer of one large pull. Calls `started` once an error response can no longer be given. */
type Build = (writer: PullBodyWriter, started: () => void, goOn: () => void) => Promise<void>;

/** Drops the connection of an answer the gate gives up on. */
function cutOf(response: Response, logger: Logger): () => void {
  return () => {
    logger.warn({ requestId: response.locals.requestId, event: 'first_sync_cut' });
    response.req.socket.destroy();
  };
}

/**
 * The sync protocol's endpoints (sync-protocol.md). Before anything here, the body parser answers `400` to a body that
 * isn't JSON or is over 4 MB (`configureApp`), even without a session. Then the checks of "Every request", in order:
 */
@Controller('sync')
// 1. a signed-in person, the one the client names, else 401;
@UseGuards(ActorGuard, SyncUserGuard)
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
    description: 'The protocol version is newer than the server, or too many large pulls at once (`Retry-After`)',
  })
  pull(
    @SignedIn() user: RequestUser,
    @Body({ schema: pullRequestSchema }) request: PullRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PullResponse | StreamableFile> {
    if (request.cursor === null) return this.firstSync(user.userId, request, response);
    return this.laterPull(user.userId, request, response);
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
   * accepts `application/x-ndjson`, one change a line.
   */
  private firstSync(userId: string, request: PullRequest, response: Response): Promise<StreamableFile> {
    const format = response.req.accepts(['application/json', PULL_LINES_TYPE]) === PULL_LINES_TYPE ? 'ndjson' : 'json';
    return this.inTurn(userId, request.workspace_id, response, format, async (writer, started, goOn) => {
      await this.pulls.firstSync(userId, request.workspace_id, {
        head: async (head) => {
          goOn();
          await writer.head(head);
          started();
        },
        changes: async (changes) => {
          goOn();
          await writer.changes(changes);
        },
      });
    });
  }

  /** A pull with a cursor is answered at once, unless it reads so much that it waits its turn too (#629). */
  private async laterPull(
    userId: string,
    request: PullRequest,
    response: Response,
  ): Promise<PullResponse | StreamableFile> {
    const small = await this.pulls.pullIfSmall(userId, request);
    if (small) return small;
    return this.inTurn(userId, request.workspace_id, response, 'json', async (writer, started, goOn) => {
      const result = await this.pulls.pull(userId, request);
      goOn();
      started();
      if (result.type !== 'changes') return writer.value(result);
      const { changes, ...head } = result;
      await writer.head(head);
      for (let at = 0; at < changes.length; at += CHANGES_AT_ONCE) {
        await writer.changes(changes.slice(at, at + CHANGES_AT_ONCE));
        goOn();
      }
    });
  }

  /**
   * Waits for a turn and answers with what `build` writes. The database never waits for the client: what it has not
   * taken yet waits compressed in an `AnswerSpool`, and the gate counts it. A current client that gets no turn in time
   * is told to come back. An earlier web build can't say that it is waiting, so its `200` is started instead and held
   * open until its turn.
   */
  private async inTurn(
    userId: string,
    workspaceId: string,
    response: Response,
    format: PullBodyFormat,
    build: Build,
  ): Promise<StreamableFile> {
    const over = answerOver(response);
    let place: FirstSyncPlace | null = null;
    try {
      place = await this.firstSyncs.enter(userId, over);
    } catch (error) {
      const hold = !over.aborted && isEarlierBuild(response) && this.firstSyncs.waitingFor(userId) < HELD_PER_PERSON;
      if (!hold) throw error;
      // While an error response can still be given.
      await this.pulls.assertMember(userId, workspaceId);
    }

    const answer = new AnswerSpool((error) => {
      this.report(error, response);
      response.destroy();
    });
    afterAnswer(over, () => answer.destroy());
    const writer = new PullBodyWriter((chunk) => answer.append(chunk), { format, gzip: true });
    if (place) await this.produce(place, build, writer, answer, over, response, false);
    else void this.holdForTurn(userId, build, writer, answer, over, response);

    response.setTimeout(SEND_STALL_MS, () => response.destroy());
    response.setHeader('Vary', 'Accept, Accept-Encoding');
    const type = `${format === 'ndjson' ? PULL_LINES_TYPE : 'application/json'}; charset=utf-8`;
    if (response.req.acceptsEncodings('gzip') === 'gzip') {
      response.setHeader('Content-Encoding', 'gzip');
      return new StreamableFile(answer, { type });
    }
    const plain = createGunzip();
    answer.pipe(plain);
    afterAnswer(over, () => plain.destroy());
    return new StreamableFile(plain, { type });
  }

  private async holdForTurn(
    userId: string,
    build: Build,
    writer: PullBodyWriter,
    answer: AnswerSpool,
    over: AbortSignal,
    response: Response,
  ): Promise<void> {
    writer.pad();
    const padding = setInterval(() => writer.pad(), HELD_PAD_MS);
    try {
      const turn = this.firstSyncs.enter(userId, over, HELD_WAIT_SECONDS);
      const place = await turn.finally(() => clearInterval(padding));
      await this.produce(place, build, writer, answer, over, response, true);
    } catch {
      // No turn: the status has gone out, so the connection is cut and the client asks again.
      writer.discard();
      response.destroy();
    }
  }

  /**
   * Runs `build`. Resolves once there is something to answer with: a failure before that is thrown, and becomes an
   * ordinary error response. After it, or if `answering` from the start, the status has gone out, so the connection is
   * cut and the client sees an answer that never ended.
   */
  private produce(
    place: FirstSyncPlace,
    build: Build,
    writer: PullBodyWriter,
    answer: AnswerSpool,
    over: AbortSignal,
    response: Response,
    answering: boolean,
  ): Promise<void> {
    const goOn = () => {
      if (over.aborted) throw new ClientGone();
    };
    return new Promise<void>((resolve, reject) => {
      let started = answering;
      const start = () => {
        started = true;
        resolve();
      };
      build(writer, start, goOn)
        .then(async () => {
          await writer.end();
          answer.finish();
          place.built(writer.length, cutOf(response, this.logger));
          afterAnswer(over, () => place.done());
          resolve();
        })
        .catch((error: unknown) => {
          writer.discard();
          place.done();
          // A client that has gone reads no answer, and leaving is not a fault: `ServerBusyException` isn't reported.
          if (!started) {
            return reject(error instanceof ClientGone ? new ServerBusyException(FIRST_SYNC_RETRY_SECONDS) : error);
          }
          // Removed from the workspace while the answer was held: nothing failed, and the retry gets the `404`.
          if (!(error instanceof ClientGone || error instanceof NotFoundException)) this.report(error, response);
          response.destroy();
          resolve();
        });
    });
  }

  private report(error: unknown, response: Response): void {
    this.logger.error({ requestId: response.locals.requestId, error: errorForLog(error) });
    captureError(error, { source: 'sync_pull' });
  }
}
