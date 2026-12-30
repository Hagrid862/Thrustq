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
  UnauthorizedException,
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
  SYNC_BUILD_HEADER,
  SYNC_USER_HEADER,
} from '@thrustq/shared';
import type { Response } from 'express';
import { ActorGuard, SignedIn } from '../actor/actor.guard.js';
import { ActorResolver, type RequestUser } from '../actor/actor-resolver.js';
import { errorForLog } from '../common/error-for-log.js';
import { ServerBusyException } from '../common/errors.js';
import { captureError } from '../monitoring/monitoring.js';
import { AnswerSpool } from './answer-spool.js';
import { type ClientBuild, changesForBuild, linesForBuild } from './earlier-build.js';
import { FIRST_SYNC_RETRY_SECONDS, FirstSyncGate, type FirstSyncPlace } from './first-sync-gate.js';
import { ProtocolVersionInterceptor } from './protocol-version.interceptor.js';
import { PullService } from './pull.service.js';
import { type PullBodyFormat, PullBodyWriter } from './pull-body.js';
import { PushService } from './push.service.js';
import { SyncBodyGuard } from './sync-body.guard.js';
import { SyncUserGuard } from './sync-user.guard.js';

/** A large answer whose reader takes nothing for this long is cut off, so it can't wait for them for ever. */
const SEND_STALL_MS = 60_000;

/**
 * The web's proxy gives up on an API that sends nothing for 30 s. An answer that isn't built `quietAfterMs` after the
 * request came is started all the same, and says every `padEveryMs` that it is still coming (`PullBodyWriter.pad`).
 * Mutable for the tests only.
 */
export const ANSWER_PACE = { quietAfterMs: 20_000, padEveryMs: 10_000 };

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
 * A web build from before first syncs took turns shows a `503` to its first sync as a failure to load (#629). It is
 * told apart by what it does not send: every later build names its person, and asks for a first sync as lines. Only a
 * first sync is held for such a build: it pushes and pulls under one lock, so holding a later pull would hold the
 * person's changes back, and with a copy on the device a `503` is no failure to load. What such a build can't read is
 * left out of every pull (`earlier-build.ts`).
 */
function isEarlierBuild({ req }: Response): boolean {
  return req.get(SYNC_USER_HEADER) === undefined && !req.get('accept')?.includes(PULL_LINES_TYPE);
}

/** Which lists the client knows, for what to leave out of its answers (`earlier-build.ts`). */
function buildOf(response: Response): ClientBuild {
  if (isEarlierBuild(response)) return 0;
  const named = Number(response.req.get(SYNC_BUILD_HEADER));
  return Number.isInteger(named) && named > 1 ? named : 1;
}

/** Holds open an answer that has started and has no bytes ready, until the returned function is called. */
function padding(writer: PullBodyWriter): () => void {
  writer.pad();
  const timer = setInterval(() => writer.pad(), ANSWER_PACE.padEveryMs);
  return () => clearInterval(timer);
}

/** A request that waits for a turn. */
interface Turn {
  readonly userId: string;
  readonly workspaceId: string;
  readonly response: Response;
  /** When it came, in ms. */
  readonly arrived: number;
  readonly format: PullBodyFormat;
  /** Its `200` may be started ahead of the turn, and held open. */
  readonly mayHold: boolean;
}

/** Where the answer of a turn goes. */
interface Sink {
  readonly writer: PullBodyWriter;
  readonly answer: AnswerSpool;
  readonly over: AbortSignal;
  readonly response: Response;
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
 * The sync protocol's endpoints (sync-protocol.md). The checks of "Every request", in order:
 */
@Controller('sync')
// 1. a signed-in person, the one the client names, else 401; only then is the body read, 400 if not JSON or over 4 MB;
@UseGuards(ActorGuard, SyncUserGuard, SyncBodyGuard)
// 2–3. the protocol version, else 400, `upgrade_required` or 503;
@UseInterceptors(ProtocolVersionInterceptor)
// 4. the body schema (the validation pipe), else 400; 5. membership, in the service, else 404.
export class SyncController {
  private readonly logger = new Logger(SyncController.name);

  constructor(
    private readonly pulls: PullService,
    private readonly pushes: PushService,
    private readonly firstSyncs: FirstSyncGate,
    private readonly actors: ActorResolver,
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
    const arrived = Date.now();
    if (request.cursor === null) return this.firstSync(user.userId, request, response, arrived);
    return this.laterPull(user.userId, request, response, arrived);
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
  private firstSync(
    userId: string,
    request: PullRequest,
    response: Response,
    arrived: number,
  ): Promise<StreamableFile> {
    const format = response.req.accepts(['application/json', PULL_LINES_TYPE]) === PULL_LINES_TYPE ? 'ndjson' : 'json';
    const earlier = isEarlierBuild(response);
    const build = buildOf(response);
    const turn = {
      userId,
      workspaceId: request.workspace_id,
      response,
      arrived,
      format: format as PullBodyFormat,
      mayHold: earlier,
    };
    return this.inTurn(turn, async (writer, started, goOn) => {
      await this.pulls.firstSync(userId, request.workspace_id, {
        head: async (head) => {
          goOn();
          await writer.head(head);
          started();
        },
        changes: async (changes) => {
          goOn();
          await writer.changes(linesForBuild(changes, build));
        },
      });
    });
  }

  /** A pull with a cursor is answered at once, unless it reads so much that it waits its turn too (#629). */
  private async laterPull(
    userId: string,
    request: PullRequest,
    response: Response,
    arrived: number,
  ): Promise<PullResponse | StreamableFile> {
    const readable = (result: PullResponse): PullResponse =>
      result.type === 'changes' ? { ...result, changes: changesForBuild(result.changes, buildOf(response)) } : result;
    const small = await this.pulls.pullIfSmall(userId, request);
    if (small) return readable(small);
    const turn = {
      userId,
      workspaceId: request.workspace_id,
      response,
      arrived,
      format: 'json' as const,
      mayHold: false,
    };
    return this.inTurn(turn, async (writer, started, goOn) => {
      const result = readable(await this.pulls.pull(userId, request));
      goOn();
      started();
      if (result.type !== 'changes') return writer.value(result);
      const { changes, ...head } = result;
      await writer.head(head);
      for (let at = 0; at < changes.length; at += CHANGES_AT_ONCE) {
        await writer.changes(changes.slice(at, at + CHANGES_AT_ONCE).map((change) => JSON.stringify(change)));
        goOn();
      }
    });
  }

  /**
   * Waits for a turn and answers with what `build` writes. The database never waits for the client: what it has not
   * taken yet waits compressed in an `AnswerSpool`, and the gate counts it. A client that gets no turn in time is told
   * to come back, except where the answer `mayHold`: its `200` is started instead and held open until its turn.
   */
  private async inTurn(turn: Turn, build: Build): Promise<StreamableFile> {
    const { userId, response, format } = turn;
    const over = answerOver(response);
    let place: FirstSyncPlace | null = null;
    try {
      place = await this.firstSyncs.enter(userId, over);
    } catch (error) {
      const hold = turn.mayHold && !over.aborted && this.firstSyncs.waitingFor(userId) < HELD_PER_PERSON;
      if (!hold) throw error;
      // While an error response can still be given.
      await this.pulls.assertMember(userId, turn.workspaceId);
    }
    if (place && !(await this.stillTheirs(turn, place))) throw new UnauthorizedException('Sign in to continue');

    const answer = new AnswerSpool(
      (error) => {
        this.report(error, response);
        response.destroy();
      },
      (error) => this.report(error, response),
    );
    afterAnswer(over, () => answer.destroy());
    const writer = new PullBodyWriter((chunk) => answer.append(chunk), { format, gzip: true });
    const sink: Sink = { writer, answer, over, response };
    if (place) await this.produce(place, build, sink, turn.arrived);
    else void this.holdForTurn(turn, build, sink);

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

  /**
   * Whether the session that sent the request is still this person's, asked when its turn has come: they may have signed
   * out while it waited, and then nothing is read for them. If not, or if that can't be told, the place is given up.
   */
  private async stillTheirs({ userId, response }: Turn, place: FirstSyncPlace): Promise<boolean> {
    try {
      const signedIn = await this.actors.stillSignedIn(response.req);
      if (signedIn === userId) return true;
    } catch (error) {
      place.done();
      throw error;
    }
    place.done();
    return false;
  }

  private async holdForTurn(turn: Turn, build: Build, sink: Sink): Promise<void> {
    const { writer, over, response } = sink;
    const stopPadding = padding(writer);
    try {
      const place = await this.firstSyncs.enter(turn.userId, over, HELD_WAIT_SECONDS);
      // The status has gone out, so there is no `401` to give: the connection is cut, and the retry gets it.
      if (await this.stillTheirs(turn, place)) return await this.produce(place, build, sink, null, stopPadding);
    } catch (error) {
      // No turn in time, or the client left. Anything else is a fault.
      if (!(error instanceof ServerBusyException)) this.report(error, response);
    }
    stopPadding();
    writer.discard();
    response.destroy();
  }

  /**
   * Runs `build`. Resolves once there is something to answer with: a failure before that is thrown, and becomes an
   * ordinary error response. After it the status has gone out, so the connection is cut and the client sees an answer
   * that never ended. `arrived` is when the request came; `null` when the answer has started already, and `stopPadding`
   * then ends what holds it open.
   */
  private produce(
    place: FirstSyncPlace,
    build: Build,
    { writer, answer, over, response }: Sink,
    arrived: number | null,
    stopPadding: () => void = () => {},
  ): Promise<void> {
    const goOn = () => {
      if (over.aborted) throw new ClientGone();
    };
    return new Promise<void>((resolve, reject) => {
      let started = arrived === null;
      const start = () => {
        started = true;
        resolve();
      };
      let stop = stopPadding;
      const quiet =
        arrived === null
          ? undefined
          : setTimeout(
              () => {
                stop = padding(writer);
                start();
              },
              Math.max(0, arrived + ANSWER_PACE.quietAfterMs - Date.now()),
            );
      // Nothing may be padded once the answer is being closed.
      const settle = () => {
        clearTimeout(quiet);
        stop();
      };
      build(writer, start, goOn)
        .then(async () => {
          settle();
          await writer.end();
          answer.finish();
          place.built(writer.length, cutOf(response, this.logger), answer.keptInMemory);
          afterAnswer(over, () => place.done(response.writableFinished));
          resolve();
        })
        .catch((error: unknown) => {
          settle();
          writer.discard();
          place.done(false);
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
