import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SYNC_USER_HEADER } from '@thrustq/shared';

// A local stand-in for a deployed Thrustq: records every request and answers from settable handlers.

export interface Recorded {
  readonly method: string;
  readonly path: string;
  readonly cookie: string | undefined;
  readonly syncUser: string | string[] | undefined;
  readonly body: unknown;
}

export interface Reply {
  readonly status?: number;
  readonly body?: unknown;
  /** Sent as is, instead of JSON. */
  readonly raw?: string;
  readonly headers?: Record<string, string>;
}

export type Handler = (request: Recorded) => Reply;

export const WORKSPACE_ID = '0192f0a0-0000-7000-8000-000000000001';

export const pullChanges = (changes: unknown[] = []) => ({
  type: 'changes',
  cursor: '42',
  purge: { teams: [], projects: [] },
  bootstrap: { teams: [], projects: [], workspace: true },
  changes,
});

/** The answers of a healthy deployment, one per route. Override a route to break it. */
export function healthy(): Record<string, Handler> {
  return {
    'GET /': () => ({ raw: '<html></html>', headers: { 'content-type': 'text/html' } }),
    'GET /api/health': () => ({ body: { status: 'ok', database: 'ok', migrations: 'current' } }),
    'POST /api/auth/sign-in': () => ({ body: { status: 'email_sent' } }),
    'GET /api/auth/me': () => ({
      body: {
        user: { id: '0192f0a0-0000-7000-8000-000000000002', email: 'ada@example.com', name: null },
        workspace: { id: WORKSPACE_ID, name: 'Acme', slug: 'acme', role: 'owner' },
        workspaces: [{ id: WORKSPACE_ID, name: 'Acme', slug: 'acme', role: 'owner', logoId: null }],
        canCreateWorkspace: false,
      },
    }),
    'POST /api/sync/pull': () => ({ body: pullChanges() }),
  };
}

export class FakeServer {
  readonly requests: Recorded[] = [];
  routes: Record<string, Handler> = healthy();
  private server: Server = createServer((request, response) => void this.handle(request, response));
  origin = '';

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  reset(): void {
    this.requests.length = 0;
    this.routes = healthy();
  }

  private async handle(request: IncomingMessage, response: import('node:http').ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    const recorded: Recorded = {
      method: request.method ?? 'GET',
      path: request.url ?? '/',
      cookie: request.headers.cookie,
      syncUser: request.headers[SYNC_USER_HEADER],
      body: text ? JSON.parse(text) : undefined,
    };
    this.requests.push(recorded);
    const handler = this.routes[`${recorded.method} ${recorded.path}`];
    const reply = handler ? handler(recorded) : { status: 404, body: { error: 'not_found' } };
    response.writeHead(reply.status ?? 200, {
      ...(reply.raw === undefined ? { 'content-type': 'application/json' } : {}),
      ...reply.headers,
    });
    response.end(reply.raw ?? JSON.stringify(reply.body ?? {}));
  }
}
