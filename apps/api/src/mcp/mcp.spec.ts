import type { INestApplication } from '@nestjs/common';
import type { ApiTokenScope } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { rateLimitCounter } from '../database/schema.js';
import { as, startApp, uuid7 } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createProject, createTeam, createUser, createWorkspace, createWorkspaceMember } from '../test/factories.js';

// The protocol side of the hosted MCP endpoint: who is let in, what is refused before a tool is reached, and that a
// tool call does what it says. Who sees what is in the leak suite (`leak-suite/mcp-paths.spec.ts`).

describe.runIf(hasTestDatabase)('the hosted MCP endpoint', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let userId: string;
  let projectId: string;
  const secrets = {} as Record<ApiTokenScope, string>;

  beforeAll(async () => {
    app = await startApp(database.url);
    await app.listen(0, '127.0.0.1');
    const db = database.db;
    const workspaceId = (await createWorkspace(db)).id;
    userId = (await createUser(db)).id;
    await createWorkspaceMember(db, { workspaceId, userId, role: 'owner' });
    const teamId = (await createTeam(db, { workspaceId, name: 'Core' })).id;
    projectId = (await createProject(db, { teamId, name: 'Web', prefix: 'WEB' })).id;
    const tokens = app.get(ApiTokenService);
    for (const scope of ['read', 'read_write'] as const) {
      secrets[scope] = (await tokens.create(userId, { name: scope, scope, expiresInDays: 30 })).secret;
    }
  });
  afterAll(() => app?.close());

  const post = (scope?: ApiTokenScope) => {
    const sent = request(app.getHttpServer()).post('/api/mcp').set('Accept', 'application/json, text/event-stream');
    return scope ? sent.set('Authorization', `Bearer ${secrets[scope]}`) : sent;
  };

  async function send(scope: ApiTokenScope, method: string, params: object = {}) {
    await database.db.delete(rateLimitCounter);
    const answer = await post(scope).send({ jsonrpc: '2.0', id: 1, method, params });
    expect(answer.status, `${method}: ${answer.text?.slice(0, 400)}`).toBe(200);
    return answer.body.result;
  }

  async function tool(name: string, args: object) {
    const result = await send('read_write', 'tools/call', { name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? '';
    expect(result.isError, text).toBeFalsy();
    return JSON.parse(text.slice(text.indexOf('<thrustq-data>') + 14, text.indexOf('</thrustq-data>')));
  }

  const names = async (scope: ApiTokenScope) =>
    ((await send(scope, 'tools/list')).tools as { name: string }[]).map((entry) => entry.name);

  it('initializes, and offers the write tools to a read and write token only', async () => {
    const result = await send('read', 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    });
    expect(result.serverInfo.name).toBe('thrustq');
    const read = await names('read');
    expect(read).toContain('get_issue');
    expect(read).not.toContain('create_issue');
    expect(await names('read_write')).toContain('create_issue');
  });

  it('accepts a notification without an answer', async () => {
    const answer = await post('read').send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(answer.status).toBe(202);
  });

  it('does what a tool says, and links to the web app', async () => {
    const made = await tool('create_issue', { title: 'Made over MCP', project_id: projectId });
    expect(made).toMatchObject({ key: 'WEB-1', title: 'Made over MCP' });
    expect(made.url).toMatch(/^https:\/\/app\.thrustq\.test\/.+\/issue\/WEB-1$/);
    const file = await tool('upload_attachment', { issue: 'WEB-1', name: 'notes.txt', text: 'Read me' });
    expect(await tool('get_attachment', { attachment_id: file.id })).toMatchObject({ text: 'Read me' });
  });

  it('lets in an API token only', async () => {
    const message = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    expect((await post().send(message)).status).toBe(401);
    expect((await post().set('Authorization', 'Bearer tq_pat_nothing').send(message)).status).toBe(401);
    // A browser session is not enough.
    const session = await as(app, userId).post('/api/mcp', message);
    expect(session.status).toBe(401);
  });

  it('reads no body before it knows the caller', async () => {
    // Were a parser to read it first, the answer would be about the body.
    const broken = await post().set('Content-Type', 'application/json').send('{');
    expect(broken.status).toBe(401);
    const form = await post().type('form').send({ a: '1' });
    expect(form.status).toBe(401);
    // Over the default limit of 100 kB, which a parser would refuse with 400.
    const big = await post().send({ pad: 'x'.repeat(200 * 1024) });
    expect(big.status).toBe(401);
  });

  it('refuses a foreign Origin, whatever the token', async () => {
    const answer = await post('read_write')
      .set('Origin', 'https://evil.example')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(answer.status).toBe(403);
  });

  it('refuses a batch, a body over 1 MB, another content type and broken JSON', async () => {
    await database.db.delete(rateLimitCounter);
    const message = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    expect((await post('read').send([message, message])).status).toBe(400);
    const big = await post('read').send({ ...message, params: { pad: 'x'.repeat(1024 * 1024) } });
    expect(big.status).toBe(400);
    expect(big.body.message).toBe('The request body is too large');
    expect((await post('read').type('form').send({ a: '1' })).status).toBe(415);
    const broken = await post('read').set('Content-Type', 'application/json').send('{');
    expect(broken.status).toBe(400);
  });

  it('has no stream and no session', async () => {
    for (const method of ['get', 'delete'] as const) {
      const answer = await request(app.getHttpServer())[method]('/api/mcp');
      expect(answer.status).toBe(405);
      expect(answer.headers.allow).toBe('POST');
    }
  });

  it('leaves the bodies of the other routes to their parsers', async () => {
    await database.db.delete(rateLimitCounter);
    const answer = await request(app.getHttpServer())
      .post(`/api/issues/${uuid7()}/comments`)
      .set('Authorization', `Bearer ${secrets.read_write}`)
      .send({ body: 'x' });
    expect(answer.status).toBe(404);
  });
});
