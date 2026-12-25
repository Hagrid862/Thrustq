import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ApiTokenScope } from '@thrustq/shared';
import { createThrustqServer } from './server.js';

/** A token of the real shape (`tq_pat_` and 43 characters) that appears nowhere else: the canary of the leak tests. */
export const CANARY = `tq_pat_CANARY${'x'.repeat(37)}`;

export const ids = {
  user: '019b0000-0000-7000-8000-000000000001',
  workspace: '019b0000-0000-7000-8000-000000000002',
  project: '019b0000-0000-7000-8000-000000000003',
  team: '019b0000-0000-7000-8000-000000000004',
  issue: '019b0000-0000-7000-8000-000000000005',
  other: '019b0000-0000-7000-8000-000000000006',
  label: '019b0000-0000-7000-8000-000000000007',
  comment: '019b0000-0000-7000-8000-000000000008',
  relation: '019b0000-0000-7000-8000-000000000009',
  cycle: '019b0000-0000-7000-8000-00000000000a',
};

export const at = '2026-12-14T09:00:00.000Z';

export function issueSummary(overrides: Record<string, unknown> = {}) {
  return {
    id: ids.issue,
    key: 'WEB-42',
    number: 42,
    workspace_id: ids.workspace,
    title: 'Fix the login redirect',
    status: 'in_progress',
    priority: 'high',
    assignee: { id: ids.user, name: 'Ada Lovelace' },
    labels: [{ id: ids.label, name: 'Bug', color: 'red' }],
    project: { id: ids.project, name: 'Web', prefix: 'WEB', team_id: ids.team, archived: false },
    parent: null,
    cycle: null,
    due_date: null,
    estimate: null,
    archived_at: null,
    created_at: at,
    updated_at: at,
    ...overrides,
  };
}

export function issueFull(overrides: Record<string, unknown> = {}) {
  return {
    ...issueSummary(),
    creator: { id: ids.user, name: 'Ada Lovelace' },
    description: 'Steps to reproduce',
    description_version: 3,
    sub_issues: [],
    relations: [],
    ...overrides,
  };
}

export function comment(overrides: Record<string, unknown> = {}) {
  return {
    id: ids.comment,
    issue_id: ids.issue,
    author: { id: ids.user, name: 'Ada Lovelace' },
    body: 'Fixed in the next release.',
    created_at: at,
    edited_at: null,
    ...overrides,
  };
}

export const me = {
  user: { id: ids.user, email: 'ada@example.test', name: 'Ada Lovelace' },
  workspace: { id: ids.workspace, name: 'Acme', slug: 'acme', role: 'owner' },
  workspaces: [{ id: ids.workspace, name: 'Acme', slug: 'acme', role: 'owner', logoId: null }],
  canCreateWorkspace: false,
};

export const tokenSelf = (scope: ApiTokenScope) => ({
  id: ids.other,
  name: 'Claude',
  scope,
  workspace: { id: ids.workspace, name: 'Acme', slug: 'acme' },
  expiresAt: '2027-01-14T09:00:00.000Z',
  lastUsedAt: null,
  createdAt: at,
});

export type Seen = { method: string; path: string; headers: IncomingMessage['headers']; body: unknown };
export type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
export type Handler = (request: Seen) => Reply | undefined;

/** A fake Thrustq API on a local port. `handler` answers a request, or returns nothing to say 404. */
export async function fakeApi(handler: Handler): Promise<{ url: string; seen: Seen[]; close: () => Promise<void> }> {
  const seen: Seen[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const entry: Seen = {
        method: request.method ?? 'GET',
        path: request.url ?? '/',
        headers: request.headers,
        body: raw ? JSON.parse(raw) : undefined,
      };
      seen.push(entry);
      const reply = handler(entry) ?? {
        status: 404,
        body: { code: 'not_found', message: 'No such thing', requestId: 'r-404' },
      };
      response.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json', ...reply.headers });
      response.end(reply.body === undefined ? '' : JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** Starts the server for `token` against `baseUrl` and connects an MCP client to it in the same process. */
export async function connect(options: {
  baseUrl: string;
  token?: string;
  log?: (line: string) => void;
  now?: () => number;
}) {
  const lines: string[] = [];
  const { server, scope } = await createThrustqServer({
    baseUrl: options.baseUrl,
    token: options.token ?? CANARY,
    log: (line) => {
      lines.push(line);
      options.log?.(line);
    },
    retryDelayMs: 1,
    now: options.now,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, scope, lines, close: () => client.close() };
}

/** The text of a tool result. */
export function textOf(result: unknown): string {
  return (result as { content: { type: string; text: string }[] }).content.map((part) => part.text).join('\n');
}

/** The JSON between the markers of a tool result. */
// biome-ignore lint/suspicious/noExplicitAny: a test reads whatever shape the tool answered
export function dataOf(result: unknown): any {
  const match = textOf(result).match(/<thrustq-data>\n([\s\S]*)\n<\/thrustq-data>/);
  if (!match?.[1]) throw new Error(`No data in: ${textOf(result)}`);
  return JSON.parse(match[1]);
}
