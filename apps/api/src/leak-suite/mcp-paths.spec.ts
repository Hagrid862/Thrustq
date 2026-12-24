import type { INestApplication } from '@nestjs/common';
import type { ApiTokenScope } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { rateLimitCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorld, expectAbsent, startApp, type Viewer, viewerKinds, viewers, type World } from './world.js';

// The hosted MCP endpoint (#713): a tool call is a request to the issue API with the caller's own token, so it must
// show nobody more than that API does. Every kind of person of the world asks for what is in the private project S.

describe.runIf(hasTestDatabase)('POST /api/mcp shows a token only what its person may see', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;
  const secrets = {} as Record<Viewer, string>;

  beforeAll(async () => {
    app = await startApp(database.url);
    // The endpoint calls the API it is part of, on the port it was reached on.
    await app.listen(0, '127.0.0.1');
    world = await createWorld(database.db, app);
    const tokens = app.get(ApiTokenService);
    for (const viewer of viewers) {
      const scope: ApiTokenScope = 'read_write';
      const made = await tokens.create(world.people[viewer], { name: viewer, scope, expiresInDays: 30 });
      secrets[viewer] = made.secret;
    }
  });
  afterAll(() => app?.close());

  /** The text of one tool call, whatever it answered: data, a refusal or an error. */
  async function call(viewer: Viewer, name: string, args: object): Promise<string> {
    await database.db.delete(rateLimitCounter);
    const answer = await request(app.getHttpServer())
      .post('/api/mcp')
      .set('Authorization', `Bearer ${secrets[viewer]}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    expect(answer.status, `${viewer} calls ${name}: ${answer.text?.slice(0, 400)}`).toBe(200);
    return (answer.body.result.content as { text?: string }[]).map((part) => part.text ?? '').join('\n');
  }

  const calls = (): [string, object][] => {
    const { ids, workspaceId } = world;
    return [
      ['list_issues', {}],
      ['get_issue', { issue: ids.issueS }],
      ['list_comments', { issue: ids.issueS }],
      ['list_projects', {}],
      ['get_project', { project_id: ids.projectS }],
      ['list_project_updates', { project_id: ids.projectS }],
      ['list_project_update_comments', { update_id: ids.updateS }],
      ['list_initiatives', {}],
      ['get_initiative', { initiative_id: ids.initiativeId }],
      ['list_documents', {}],
      ['get_document', { document_id: ids.documentS }],
      ['list_document_comments', { document_id: ids.documentS }],
      ['list_attachments', { issue: ids.issueS }],
      ['list_templates', {}],
      ['list_views', {}],
      ['list_dashboards', {}],
      ['list_cycles', {}],
      ['list_trash', { kind: 'issues' }],
      ['list_trash', { kind: 'documents' }],
      ['list_notifications', {}],
      // Writes that would answer with what they wrote on.
      ['update_issue', { issue: ids.issueS, title: 'Changed' }],
      ['duplicate_issue', { issue: ids.issueS }],
      ['save_document_comment', { document_id: ids.documentS, body: 'x' }],
      ['delete_item', { kind: 'document_comment', id: ids.documentCommentS }],
      // A workspace id is no argument of any tool: it comes from the token's person.
      ['list_issues', { workspace_id: workspaceId }],
    ];
  };

  it.each(viewers.map((viewer) => [viewerKinds[viewer], viewer] as const))(
    '%s gets nothing through the tools that the person may not see',
    async (_kind, viewer) => {
      const hidden = world.rows.filter((row) => !row.to.includes(viewer));
      for (const [name, args] of calls()) {
        // The owner and the members of S may write there; only the reads are asked for them.
        const writes = /^(update|duplicate|save|delete)_/.test(name);
        if (writes && (viewer === 'owner' || viewer === 'projectMember')) continue;
        const text = await call(viewer, name, args);
        const sent = JSON.stringify(args);
        // The trash answers with what is in it, to who saw it before (`rest-paths.spec.ts` says who that is).
        const inTrash = name.startsWith('list_trash') && ['owner', 'teamMember', 'projectMember'].includes(viewer);
        for (const row of hidden.filter((entry) => !(inTrash && entry.name === 'document in the trash'))) {
          for (const needle of row.needles) expectAbsent(text, needle, `${viewer} calls ${name}`);
          // An id the call itself named is no news.
          if (!sent.includes(row.id)) expectAbsent(text, row.id, `${viewer} calls ${name}`);
        }
      }
    },
  );
});
