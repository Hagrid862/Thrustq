import type { INestApplication } from '@nestjs/common';
import { type ApiTokenScope, apiErrorSchema, apiTokenListSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { apiToken, issue, workspaceCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  as,
  createWorld,
  expectAbsent,
  pullBody,
  startApp,
  uuid7,
  type Viewer,
  viewerKinds,
  viewers,
  type World,
} from './world.js';

// API tokens in the leak suite (#404, epic #403): a token acts as its owner, so a person without access to a private
// project reaches it no better with a token than with the session. Every kind of person gets a `read` token and a
// `read_write` token, and each is sent where the session of the same person was sent in the other files: pull, the
// routes that read workspace data, the writes under a hidden project and the token routes. Through a token the answers
// are the same as through the session (status and body), nothing hidden is in them, and nothing is written that the
// session could not write. The titles of the token route tests name the routes, and `coverage.spec.ts` checks that.

const SCOPES: readonly ApiTokenScope[] = ['read', 'read_write'];

describe.runIf(hasTestDatabase)('leak suite: API tokens', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;
  const secrets = {} as Record<Viewer, Record<ApiTokenScope, string>>;

  beforeAll(async () => {
    app = await startApp(database.url);
    world = await createWorld(database.db, app);
    const tokens = app.get(ApiTokenService);
    for (const viewer of viewers) {
      const made = {} as Record<ApiTokenScope, string>;
      for (const scope of SCOPES) {
        made[scope] = (
          await tokens.create(world.people[viewer], { name: `${viewer} ${scope}`, scope, expiresInDays: 30 })
        ).secret;
      }
      secrets[viewer] = made;
    }
  });
  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());
  const session = (viewer: Viewer) => as(app, world.people[viewer]);
  /** The same calls as `as()`, with a token instead of the session. */
  const token = (viewer: Viewer, scope: ApiTokenScope) => {
    const auth = { Authorization: `Bearer ${secrets[viewer][scope]}` };
    return {
      get: (path: string) => http().get(path).set(auth),
      post: (path: string, body: unknown = {}) =>
        http()
          .post(path)
          .set(auth)
          .send(body as object),
      delete: (path: string) => http().delete(path).set(auth),
    };
  };
  const label = (viewer: Viewer, scope: ApiTokenScope) => `${viewer} (${viewerKinds[viewer]}) with a ${scope} token`;
  const sameAs = (response: request.Response) => ({ status: response.status, body: withoutRequestId(response.body) });
  const withoutRequestId = (body: unknown) => {
    if (typeof body !== 'object' || body === null) return body;
    // The export says when it was made, to the millisecond.
    const { requestId: _requestId, exportedAt: _exportedAt, ...rest } = body as Record<string, unknown>;
    return rest;
  };
  /** Every needle of every row of W the person may not receive. */
  const hiddenFrom = (viewer: Viewer) =>
    world.rows.filter((row) => row.workspace === 'W' && !row.to.includes(viewer)).flatMap((row) => row.needles);
  const expectNothingHidden = (viewer: Viewer, scope: ApiTokenScope, text: string) => {
    for (const needle of hiddenFrom(viewer)) expectAbsent(text, needle, label(viewer, scope));
  };
  const lastSeq = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, world.workspaceId)))[0]
      ?.lastSeq;

  describe('POST /api/sync/pull with a token', () => {
    it.each(viewers.flatMap((viewer) => SCOPES.map((scope) => [viewer, scope] as const)))(
      'gives %s with a %s token what their session gets: nothing of the private project they may not see',
      async (viewer, scope) => {
        const body = pullBody(world.workspaceId, null);
        const byToken = await token(viewer, scope).post('/api/sync/pull', body);
        const bySession = await session(viewer).post('/api/sync/pull', body);
        expect(sameAs(byToken), label(viewer, scope)).toEqual(sameAs(bySession));
        expectNothingHidden(viewer, scope, byToken.text);
        for (const row of world.rows.filter(
          (candidate) => candidate.workspace === 'W' && !candidate.to.includes(viewer),
        )) {
          expectAbsent(byToken.text, row.id, `${label(viewer, scope)}: ${row.name} id`);
        }
      },
    );

    it('gives the person who may see the private project its rows, so the comparison above can fail', async () => {
      const response = await token('projectMember', 'read').post('/api/sync/pull', pullBody(world.workspaceId, null));
      expect(response.status).toBe(200);
      expect(response.text).toContain('zq-');
      const hidden = await token('teamMember', 'read').post('/api/sync/pull', pullBody(world.workspaceId, null));
      expect(hidden.text.length).toBeLessThan(response.text.length);
    });
  });

  describe('the routes that read workspace data, with a token', () => {
    const reads: readonly { route: string; send: (who: ReturnType<typeof token>, w: World) => request.Test }[] = [
      {
        route: 'GET /api/workspaces/{workspaceId}/export',
        send: (who, w) => who.get(`/api/workspaces/${w.workspaceId}/export`),
      },
      { route: 'GET /api/invitations', send: (who) => who.get('/api/invitations') },
      {
        route: 'POST /api/projects/{projectId}/access-impact',
        send: (who, w) => who.post(`/api/projects/${w.ids.projectS}/access-impact`, { access: 'public' }),
      },
      { route: 'GET /api/auth/me', send: (who) => who.get('/api/auth/me') },
    ];

    it.each(reads.map((read) => [read.route, read] as const))(
      '%s answers a token as it answers the session',
      async (_route, read) => {
        for (const viewer of viewers) {
          for (const scope of SCOPES) {
            const byToken = await read.send(token(viewer, scope), world);
            const bySession = await read.send(session(viewer), world);
            expect(sameAs(byToken), label(viewer, scope)).toEqual(sameAs(bySession));
            if (viewer !== 'owner' && viewer !== 'projectMember') expectNothingHidden(viewer, scope, byToken.text);
          }
        }
      },
    );
  });

  describe('POST /api/sync/push with a token', () => {
    const hiddenWrites = (viewer: Viewer) => [
      { name: 'issue.create', args: { id: uuid7(), project_id: world.ids.projectS, title: 'zq-planted by token' } },
      { name: 'issue.set_title', args: { issue_id: world.ids.issueS, title: 'zq-planted title by token' } },
      { name: 'issue.set_status', args: { issue_id: world.ids.issueS, status: 'done' } },
      { name: 'issue.set_assignee', args: { issue_id: world.ids.issueS, assignee_id: world.people[viewer] } },
      { name: 'issue.move', args: { issue_id: world.ids.issueS, project_id: world.ids.projectP } },
      {
        name: 'comment.create',
        args: { id: uuid7(), issue_id: world.ids.issueS, body: 'zq-planted comment by token' },
      },
      { name: 'comment.edit', args: { comment_id: world.ids.commentS, body: 'zq-planted edit by token' } },
      { name: 'comment.delete', args: { comment_id: world.ids.commentS } },
    ];
    const pushOf = (workspaceId: string, mutations: readonly { name: string; args: Record<string, unknown> }[]) => ({
      protocol_version: 1,
      workspace_id: workspaceId,
      client_id: uuid7(),
      mutations: mutations.map(({ name, args }) => ({ mutation_id: uuid7(), name, args })),
    });
    const secretTitle = async () =>
      (await database.db.select({ title: issue.title }).from(issue).where(eq(issue.id, world.ids.issueS)))[0]?.title;

    it('cannot change the private project with read_write, for anyone who may not see it: not_found, and nothing is written', async () => {
      const before = { seq: await lastSeq(), title: await secretTitle() };
      for (const viewer of ['teamMember', 'nonMember', 'otherTeamMember'] as const) {
        const response = await token(viewer, 'read_write').post(
          '/api/sync/push',
          pushOf(world.workspaceId, hiddenWrites(viewer)),
        );
        expect(response.status, label(viewer, 'read_write')).toBe(200);
        const results = (response.body as { results: { status: string; code?: string }[] }).results;
        expect(results).toHaveLength(hiddenWrites(viewer).length);
        for (const result of results)
          expect(result, label(viewer, 'read_write')).toMatchObject({ status: 'rejected', code: 'not_found' });
      }
      // Another workspace's owner, naming this one's ids from their own workspace.
      const foreign = await token('outsider', 'read_write').post(
        '/api/sync/push',
        pushOf(world.otherWorkspaceId, hiddenWrites('outsider')),
      );
      for (const result of (foreign.body as { results: unknown[] }).results) {
        expect(result).toMatchObject({ status: 'rejected', code: 'not_found' });
      }
      // Someone outside the workspace: 404 for the whole request, as for the session.
      for (const viewer of ['former', 'outsider', 'stranger'] as const) {
        const response = await token(viewer, 'read_write').post(
          '/api/sync/push',
          pushOf(world.workspaceId, hiddenWrites(viewer)),
        );
        expect(response.status, label(viewer, 'read_write')).toBe(404);
      }
      expect({ seq: await lastSeq(), title: await secretTitle() }).toEqual(before);
    });

    it('cannot change anything with read, for anyone, the owner included: 403, and nothing is written', async () => {
      const before = await lastSeq();
      for (const viewer of viewers) {
        const response = await token(viewer, 'read').post(
          '/api/sync/push',
          pushOf(world.workspaceId, [
            {
              name: 'issue.create',
              args: { id: uuid7(), project_id: world.ids.projectP, title: 'zq-planted by a read token' },
            },
          ]),
        );
        expect(response.status, label(viewer, 'read')).toBe(403);
        expect(apiErrorSchema.parse(response.body).code).toBe('forbidden');
        expectAbsent(response.text, 'zq-planted', label(viewer, 'read'));
      }
      expect(await lastSeq()).toEqual(before);
    });

    it('writes as its owner with read_write, so the refusals above are the rule and not a dead route', async () => {
      const id = uuid7();
      const response = await token('teamMember', 'read_write').post(
        '/api/sync/push',
        pushOf(world.workspaceId, [
          { name: 'issue.create', args: { id, project_id: world.ids.projectP, title: 'zq-written by a token' } },
        ]),
      );
      expect(response.status).toBe(200);
      expect((response.body as { results: { status: string }[] }).results).toEqual([
        expect.objectContaining({ status: 'applied' }),
      ]);
      expect(await database.db.select({ id: issue.id }).from(issue).where(eq(issue.id, id))).toHaveLength(1);
    });
  });

  describe('the token routes: POST /api/tokens, GET /api/tokens and DELETE /api/tokens/{tokenId}', () => {
    it('are refused to every token (403) and make, list or revoke nothing', async () => {
      const countOf = async () => (await database.db.select({ id: apiToken.id }).from(apiToken)).length;
      const before = await countOf();
      for (const viewer of viewers) {
        for (const scope of SCOPES) {
          const [own] = await database.db
            .select()
            .from(apiToken)
            .where(eq(apiToken.name, `${viewer} ${scope}`));
          const calls = [
            token(viewer, scope).post('/api/tokens', { name: 'minted', scope: 'read_write', expiresInDays: 365 }),
            token(viewer, scope).get('/api/tokens'),
            token(viewer, scope).delete(`/api/tokens/${own?.id}`),
          ];
          for (const call of await Promise.all(calls)) {
            expect(call.status, label(viewer, scope)).toBe(403);
            expect(call.text).not.toContain(secrets[viewer][scope]);
          }
        }
      }
      expect(await countOf()).toBe(before);
      expect(await database.db.select().from(apiToken).where(sql`${apiToken.revokedAt} is not null`)).toEqual([]);
    });

    it('show a person only their own tokens, through the session, and never a secret', async () => {
      for (const viewer of viewers) {
        const response = await session(viewer).get('/api/tokens');
        expect(response.status).toBe(200);
        const names = apiTokenListSchema
          .parse(response.body)
          .tokens.map((entry) => entry.name)
          .sort();
        expect(names, label(viewer, 'read')).toEqual([`${viewer} read`, `${viewer} read_write`].sort());
        for (const other of viewers) {
          for (const scope of SCOPES) expectAbsent(response.text, secrets[other][scope], `${viewer}'s list`);
        }
      }
    });

    it('cannot be revoked by another person: 404, and the token keeps working', async () => {
      const [target] = await database.db.select().from(apiToken).where(eq(apiToken.name, 'owner read'));
      const response = await session('teamMember').delete(`/api/tokens/${target?.id}`);
      expect(response.status).toBe(404);
      expect((await token('owner', 'read').get('/api/auth/me')).status).toBe(200);
    });
  });

  describe('a token that is revoked or has expired', () => {
    it('gets 401 and nothing, from pull and the export', async () => {
      const tokens = app.get(ApiTokenService);
      const revoked = await tokens.create(world.people.owner, {
        name: 'revoked',
        scope: 'read_write',
        expiresInDays: 30,
      });
      await session('owner').delete(`/api/tokens/${revoked.token.id}`);
      const expired = await tokens.create(world.people.owner, {
        name: 'expired',
        scope: 'read_write',
        expiresInDays: 30,
      });
      await database.db
        .update(apiToken)
        .set({ expiresAt: sql`now() - interval '1 second'`, createdAt: sql`now() - interval '2 days'` })
        .where(eq(apiToken.id, expired.token.id));
      for (const secret of [revoked.secret, expired.secret]) {
        const auth = { Authorization: `Bearer ${secret}` };
        for (const response of [
          await http().post('/api/sync/pull').set(auth).send(pullBody(world.workspaceId, null)),
          await http().get(`/api/workspaces/${world.workspaceId}/export`).set(auth),
        ]) {
          expect(response.status).toBe(401);
          expectAbsent(response.text, 'zq-', 'the answer to a dead token');
        }
      }
    });
  });
});
