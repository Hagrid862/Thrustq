import {
  BadRequestException,
  Controller,
  Inject,
  Logger,
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ApiAcceptedResponse, ApiBody, ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { answerMcpRequest } from '@thrustq/mcp';
import { ISSUE_API_BODY_BYTES } from '@thrustq/shared';
import type { Request, Response } from 'express';
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { bearerOf } from '../actor/token-actor-resolver.js';
import { DownloadGate } from '../attachment/download-gate.js';
import { CONFIG, type Config } from '../config/config.js';

/**
 * The one JSON-RPC message of the request. The body parsers leave this route alone (`app.ts`), so nothing of it is read
 * before the guards have let the caller in, and it is read here up to `ISSUE_API_BODY_BYTES` (1 MB). A batch is
 * refused: one request is one tool call, which is what the rate limits count.
 */
async function readMessage(request: Request): Promise<unknown> {
  const encoding = request.headers['content-encoding'];
  if (!request.is('application/json') || (encoding !== undefined && encoding !== 'identity')) {
    throw new UnsupportedMediaTypeException('Send the message as uncompressed application/json');
  }
  if (Number(request.headers['content-length'] ?? 0) > ISSUE_API_BODY_BYTES) throw new PayloadTooLargeException();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    // Not destroyed on the way out: the connection has still to carry the answer.
    for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > ISSUE_API_BODY_BYTES) throw new PayloadTooLargeException();
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof PayloadTooLargeException) throw error;
    // The client went away in the middle: its doing, not a failure of the server to report.
    throw new BadRequestException('The body did not arrive');
  }
  let message: unknown;
  try {
    message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BadRequestException('The body is not JSON');
  }
  if (Array.isArray(message)) throw new BadRequestException('Send one JSON-RPC message, not a batch');
  return message;
}

/**
 * The MCP server hosted over HTTP (#713), for a client that connects to a URL with an API token in place of running
 * `@thrustq/mcp` itself. It is a thin layer and holds no permission of its own: each tool call is a request to the
 * issue API of this same process with the caller's own token, so the person's role, the token's scope and workspace,
 * and the rate limits are those of that API. Only `POST` is a route: `app.ts` answers the other methods `405`.
 */
@Controller('mcp')
export class McpController {
  private readonly logger = new Logger('Mcp');
  /** An answer can hold a file, so only so many are in memory at once, for one person and for all. */
  private readonly turns = new DownloadGate();

  constructor(@Inject(CONFIG) private readonly config: Pick<Config, 'PUBLIC_APP_URL'>) {}

  @Post()
  @AllowApiToken('read')
  @ApiOperation({
    description:
      'The Model Context Protocol, Streamable HTTP transport, stateless: one JSON-RPC message in, one JSON answer. For an API token only.',
  })
  @ApiBody({ description: 'One JSON-RPC message, 1 MB at most', schema: { type: 'object' } })
  @ApiOkResponse({ description: 'The JSON-RPC answer', schema: { type: 'object' } })
  @ApiAcceptedResponse({ description: 'A notification: nothing to answer' })
  async message(@SignedIn() signedIn: RequestUser, @Req() request: Request, @Res() response: Response): Promise<void> {
    const credential = signedIn.credential;
    const token = bearerOf(request);
    // A browser session is not taken: every tool call is made with the token itself.
    if (credential?.kind !== 'api_token' || !token) {
      throw new UnauthorizedException('Send an API token as `Authorization: Bearer`');
    }
    // Read first, so a body that trickles in holds no turn others wait for.
    const message = await readMessage(request);
    if (!(await this.turns.hold(signedIn.userId, response))) return;
    response.setHeader('Cache-Control', 'no-store');
    await answerMcpRequest(request, response, message, {
      // This process, on the port the request came in on: no address of the outside is trusted or needed.
      apiUrl: `http://127.0.0.1:${request.socket.localPort}`,
      appUrl: new URL(this.config.PUBLIC_APP_URL).origin,
      token,
      scope: credential.scope,
      log: (line) => this.logger.warn({ event: 'mcp', line }),
    });
  }
}
