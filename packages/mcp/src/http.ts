import type { IncomingMessage, ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ApiTokenScope } from '@thrustq/shared';
import { createThrustqServer } from './server.js';

// The same tools over HTTP, for a server that hosts them (`POST /api/mcp`). This file is what `@thrustq/mcp` exports.

export type HostedOptions = {
  /** Where the issue API is reached from the host: every tool call is a request to it with the caller's own token. */
  apiUrl: string;
  /** Where the web app is, for links. */
  appUrl: string;
  /** The caller's token. The host has checked it before it calls this. */
  token: string;
  /** What that token may do, as the host read it: a `read` token is offered the read tools only. */
  scope: ApiTokenScope;
  log?: (line: string) => void;
};

/**
 * Answers one JSON-RPC message of the Streamable HTTP transport, already read and parsed. Stateless: a server and a
 * transport are made for this request and closed with it, so nothing of one caller is ever left for the next, and any
 * process behind a load balancer can answer any request. The answer is JSON, never a stream.
 *
 * The host authenticates the caller, checks `Origin` and bounds the body before it calls this.
 */
export async function answerMcpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  message: unknown,
  options: HostedOptions,
): Promise<void> {
  const { server } = await createThrustqServer({
    baseUrl: options.apiUrl,
    appUrl: options.appUrl,
    token: options.token,
    scope: options.scope,
    hosted: true,
    log: options.log,
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.on('close', () => {
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(request, response, message);
}
