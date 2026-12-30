import type { INestApplication } from '@nestjs/common';
import type { ApiTokenScope } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { rateLimitCounter, workspaceCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspaceMember } from '../test/factories.js';
import { as, createWorld, expectAbsent, startApp, type Viewer, viewerKinds, viewers, type World } from './world.js';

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
  async function call(viewer: Viewer, name: string, args: object, token = secrets[viewer]): Promise<string> {
    await database.db.delete(rateLimitCounter);
    const answer = await request(app.getHttpServer())
      .post('/api/mcp')
      .set('Authorization', `Bearer ${token}`)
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
      ['get_cycle_progress', { cycle_id: ids.cycleT }],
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

  // A token reaches one workspace (#716), and so do the tools, though its person is in both.
  it('gets nothing of this workspace with a token made for another one, and writes nothing', async () => {
    const person = world.people.projectMember;
    const { otherWorkspaceId, workspaceId, ids } = world;
    const sent = await as(app, world.people.owner)
      .raw(`/api/issues/${ids.issueS}/attachments`, 'zq-file-bytes')
      .set('Content-Type', 'application/octet-stream')
      .set('X-File-Name', 'zq-file.txt');
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    await createWorkspaceMember(database.db, { workspaceId: otherWorkspaceId, userId: person, role: 'owner' });
    const input = { name: 'elsewhere', scope: 'read_write' as const, expiresInDays: 30 };
    const token = (await app.get(ApiTokenService).create(person, input, otherWorkspaceId)).secret;
    const lastSeq = async () =>
      (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId)))[0]
        ?.lastSeq;

    // The token works, in its own workspace.
    const own = world.rows.find((entry) => entry.name === 'issue of workspace X');
    expect(await call('projectMember', 'get_issue', { issue: own?.id }, token)).toContain('zq-foreign');

    const board = world.rows.find((entry) => entry.name === 'dashboard of a member of S');
    const before = await lastSeq();
    const byId: [string, object][] = [
      ...calls(),
      ['get_attachment', { attachment_id: sent.body.id }],
      ['list_git_links', { issue: ids.issueS }],
      ['get_team', { team_id: ids.teamB }],
      ['delete_item', { kind: 'attachment', id: sent.body.id }],
      ['delete_item', { kind: 'document', id: ids.documentS }],
      ['delete_issue', { issue: ids.issueS }],
      ['save_dashboard', { dashboard_id: board?.id, name: 'Changed' }],
      ['delete_item', { kind: 'dashboard', id: board?.id }],
      ['set_subscription', { issue: ids.issueS, subscribed: true }],
      ['update_project', { project_id: ids.projectS, description: 'Changed' }],
    ];
    for (const [name, args] of byId) {
      const text = await call('projectMember', name, args, token);
      const asked = JSON.stringify(args);
      for (const row of world.rows.filter((entry) => entry.workspace === 'W')) {
        for (const needle of row.needles) expectAbsent(text, needle, `${name} with a token of X`);
        if (!asked.includes(row.id)) expectAbsent(text, row.id, `${name} with a token of X`);
      }
      expectAbsent(text, 'zq-file', `${name} with a token of X`);
    }
    expect(await lastSeq()).toBe(before);
  });
});
