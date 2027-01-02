import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import type { INestApplication, Type } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { type ApiTokenScope, apiErrorSchema } from '@thrustq/shared';
import { eq, isNotNull, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routeMarkers } from '../actor/actor.guard.js';
import { AppModule } from '../app.module.js';
import { ApiTokenService } from '../auth/api-token.service.js';
import { apiToken, rateLimitCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { ROUTES, type TokenReach } from './paths.js';
import { createWorld, expectAbsent, pullBody, startApp, uuid7, type Viewer, viewers, type World } from './world.js';

// API tokens in the leak suite (#404, epic #403). Tokens are deny-by-default: a request with `Authorization: Bearer`
// reaches only the routes whose handler opted in with `@AllowApiToken(...)`: `GET /api/auth/me`, `GET /api/tokens/self`
// and, since #405, the issue endpoints. This file proves it in two ways, and neither can be passed by forgetting a route:
//
// (a) Static, no database: the reach inventory in `paths.ts` equals the OpenAPI contract and equals the decorators
//     found on the controllers, and no `@Public()` route has one.
// (b) Integration: a valid `read_write` token is sent to every route the inventory calls `cookie`, as every kind of
//     person of the world, and each answers 403 and changes nothing: no row, no `last_used_at`, no failure counted.
//
// The routes that opted in (#405) have their own leak cases in `issue-api-paths.spec.ts`: a token of someone without
// access to the private project S reads, lists, searches and changes nothing of it there.

const contract = JSON.parse(readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8')) as {
  paths: Record<string, Record<string, unknown>>;
};
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.keys(item)
    .filter((method) => METHODS.includes(method))
    .map((method) => `${method.toUpperCase()} ${path}`),
);

/** Every controller reachable from the root module, found from the module metadata alone: nothing is started. */
function controllersOf(root: Type, seen = new Set<unknown>()): Type[] {
  if (seen.has(root)) return [];
  seen.add(root);
  const imports: unknown[] = Reflect.getMetadata(MODULE_METADATA.IMPORTS, root) ?? [];
  const own: Type[] = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, root) ?? [];
  const nested = imports.flatMap((imported) => {
    const module = (imported as { module?: Type }).module ?? (imported as Type);
    return typeof module === 'function' ? controllersOf(module, seen) : [];
  });
  return [...own, ...nested];
}

const toContractPath = (...parts: string[]) =>
  `/${['api', ...parts].join('/').split('/').filter(Boolean).join('/')}`.replace(/:(\w+)/g, '{$1}');

/** `'METHOD /api/path'` → what the decorators on its handler say. */
function reachByDecorators(): Map<string, { reach: TokenReach; both: boolean }> {
  const found = new Map<string, { reach: TokenReach; both: boolean }>();
  for (const controller of controllersOf(AppModule)) {
    const base: string = Reflect.getMetadata(PATH_METADATA, controller) ?? '';
    const proto = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (typeof handler !== 'function') continue;
      const method: number | undefined = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) continue;
      const path: string = Reflect.getMetadata(PATH_METADATA, handler) ?? '/';
      const markers = routeMarkers(controller, handler);
      const reach: TokenReach = markers.public ? 'public' : (markers.token ?? 'cookie');
      found.set(`${RequestMethod[method]} ${toContractPath(base, path)}`, {
        reach,
        both: markers.public && markers.token !== undefined,
      });
    }
  }
  return found;
}

describe('token reach, the static guard', () => {
  it('has a reach for every operation of the OpenAPI contract, and for nothing else', () => {
    expect(Object.keys(ROUTES).sort()).toEqual([...operations].sort());
  });

  it('equals the @AllowApiToken and @Public markers on the controllers, route by route', () => {
    const found = reachByDecorators();
    expect([...found.keys()].sort()).toEqual([...operations].sort());
    const declared = Object.fromEntries(Object.entries(ROUTES).map(([route, entry]) => [route, entry.reach]));
    const decorated = Object.fromEntries([...found].map(([route, { reach }]) => [route, reach]));
    expect(decorated).toEqual(declared);
  });

  it('has no @Public() route that also opts in to tokens: a public route never reads the Authorization header', () => {
    for (const [route, { both }] of reachByDecorators()) expect(both, route).toBe(false);
  });

  it('opens exactly the routes below to tokens, each with the scope it asks for', () => {
    const open = Object.entries(ROUTES)
      .filter(([, entry]) => entry.reach === 'read' || entry.reach === 'read_write')
      .map(([route, entry]) => `${route}: ${entry.reach}`);
    expect(open.sort()).toEqual(
      [
        'GET /api/auth/me: read',
        'GET /api/tokens/self: read',
        'DELETE /api/tokens/self: read',
        // The hosted MCP endpoint (#713): a read token is offered the read tools only.
        'POST /api/mcp: read',
        // Push to the mobile app (docs/guides/setup.md, Mobile push): the app's own device, whoever it is signed in as.
        'GET /api/push/devices/config: read',
        'PUT /api/push/devices: read_write',
        'DELETE /api/push/devices: read_write',
        // The issue endpoints (#405): reads for any token, every write for a token made with `read_write`.
        'GET /api/workspaces/{workspaceId}/issues: read',
        'POST /api/workspaces/{workspaceId}/issues: read_write',
        'POST /api/workspaces/{workspaceId}/labels: read_write',
        'POST /api/workspaces/{workspaceId}/teams/{teamId}/statuses: read_write',
        'GET /api/workspaces/{workspaceId}/teams: read',
        'GET /api/workspaces/{workspaceId}/projects: read',
        'GET /api/workspaces/{workspaceId}/cycles: read',
        'GET /api/workspaces/{workspaceId}/members: read',
        'GET /api/workspaces/{workspaceId}/labels: read',
        'GET /api/workspaces/{workspaceId}/statuses: read',
        'GET /api/workspaces/{workspaceId}/search: read',
        'GET /api/issues/{idOrKey}: read',
        'GET /api/issues/{idOrKey}/comments: read',
        'GET /api/issues/{idOrKey}/activity: read',
        'PATCH /api/issues/{idOrKey}: read_write',
        'POST /api/issues/{idOrKey}/labels: read_write',
        'DELETE /api/issues/{idOrKey}/labels/{labelId}: read_write',
        'POST /api/issues/{idOrKey}/comments: read_write',
        'POST /api/issues/{idOrKey}/relations: read_write',
        'DELETE /api/issues/{idOrKey}/relations/{relationId}: read_write',
        // Resolving a thread and reacting (#695).
        'PUT /api/issues/{idOrKey}/comments/{commentId}/resolution: read_write',
        'DELETE /api/issues/{idOrKey}/comments/{commentId}/resolution: read_write',
        'PUT /api/issues/{idOrKey}/reactions/{emoji}: read_write',
        'DELETE /api/issues/{idOrKey}/reactions/{emoji}: read_write',
        // The Inbox (#439): reading it for any token, marking read for a `read_write` token.
        'GET /api/workspaces/{workspaceId}/notifications: read',
        'POST /api/notifications/read: read_write',
        // Everything around issues (#713), and the files, document history and trash that were session only.
        'DELETE /api/issues/{idOrKey}: read_write',
        'GET /api/workspaces/{workspaceId}/documents: read',
        'POST /api/workspaces/{workspaceId}/documents: read_write',
        'GET /api/documents/{documentId}: read',
        'PATCH /api/documents/{documentId}: read_write',
        'DELETE /api/documents/{documentId}: read_write',
        'PUT /api/documents/{documentId}/location: read_write',
        'POST /api/documents/{documentId}/restore: read_write',
        'PUT /api/documents/{documentId}/reactions/{emoji}: read_write',
        'DELETE /api/documents/{documentId}/reactions/{emoji}: read_write',
        'GET /api/documents/{documentId}/comments: read',
        'POST /api/documents/{documentId}/comments: read_write',
        'PATCH /api/document-comments/{commentId}: read_write',
        'DELETE /api/document-comments/{commentId}: read_write',
        'PUT /api/document-comments/{commentId}/resolution: read_write',
        'DELETE /api/document-comments/{commentId}/resolution: read_write',
        'PUT /api/document-comments/{commentId}/reactions/{emoji}: read_write',
        'DELETE /api/document-comments/{commentId}/reactions/{emoji}: read_write',
        'GET /api/workspaces/{workspaceId}/initiatives: read',
        'POST /api/workspaces/{workspaceId}/initiatives: read_write',
        'GET /api/initiatives/{initiativeId}: read',
        'PATCH /api/initiatives/{initiativeId}: read_write',
        'DELETE /api/initiatives/{initiativeId}: read_write',
        'PUT /api/initiatives/{initiativeId}/projects/{projectId}: read_write',
        'DELETE /api/initiatives/{initiativeId}/projects/{projectId}: read_write',
        'GET /api/initiatives/{initiativeId}/updates: read',
        'POST /api/initiatives/{initiativeId}/updates: read_write',
        'PATCH /api/initiative-updates/{updateId}: read_write',
        'DELETE /api/initiative-updates/{updateId}: read_write',
        'POST /api/issues/{idOrKey}/restore: read_write',
        'PUT /api/issues/{idOrKey}/archive: read_write',
        'DELETE /api/issues/{idOrKey}/archive: read_write',
        'POST /api/issues/{idOrKey}/duplicate: read_write',
        'PUT /api/issues/{idOrKey}/duplicate-of: read_write',
        'PATCH /api/issues/{idOrKey}/comments/{commentId}: read_write',
        'DELETE /api/issues/{idOrKey}/comments/{commentId}: read_write',
        'PUT /api/issues/{idOrKey}/reminder: read_write',
        'DELETE /api/issues/{idOrKey}/reminder: read_write',
        'PUT /api/issues/{idOrKey}/subscription: read_write',
        'DELETE /api/issues/{idOrKey}/subscription: read_write',
        'GET /api/issues/{idOrKey}/attachments: read',
        'GET /api/documents/{documentId}/attachments: read',
        'GET /api/issues/{idOrKey}/git-links: read',
        'PUT /api/notifications/{notificationId}/snooze: read_write',
        'PUT /api/notifications/{notificationId}/read: read_write',
        'PUT /api/notifications/{notificationId}/archived: read_write',
        'DELETE /api/notifications/{notificationId}: read_write',
        'GET /api/projects/{projectId}: read',
        'PATCH /api/projects/{projectId}: read_write',
        'GET /api/projects/{projectId}/milestones: read',
        'POST /api/projects/{projectId}/milestones: read_write',
        'PATCH /api/milestones/{milestoneId}: read_write',
        'DELETE /api/milestones/{milestoneId}: read_write',
        'GET /api/projects/{projectId}/updates: read',
        'POST /api/projects/{projectId}/updates: read_write',
        'PATCH /api/project-updates/{updateId}: read_write',
        'DELETE /api/project-updates/{updateId}: read_write',
        'GET /api/project-updates/{updateId}/comments: read',
        'POST /api/project-updates/{updateId}/comments: read_write',
        'PATCH /api/project-update-comments/{commentId}: read_write',
        'DELETE /api/project-update-comments/{commentId}: read_write',
        'GET /api/project-updates/{updateId}/reactions: read',
        'PUT /api/project-updates/{updateId}/reactions/{emoji}: read_write',
        'DELETE /api/project-updates/{updateId}/reactions/{emoji}: read_write',
        'GET /api/workspaces/{workspaceId}/teams/{teamId}: read',
        'PATCH /api/workspaces/{workspaceId}/teams/{teamId}/settings: read_write',
        'PATCH /api/workspaces/{workspaceId}/teams/{teamId}/statuses/{statusId}: read_write',
        'DELETE /api/workspaces/{workspaceId}/teams/{teamId}/statuses/{statusId}: read_write',
        'PUT /api/workspaces/{workspaceId}/teams/{teamId}/statuses/order: read_write',
        'GET /api/cycles/{cycleId}: read',
        'GET /api/cycles/{cycleId}/progress: read',
        'PATCH /api/cycles/{cycleId}: read_write',
        'POST /api/cycles/{cycleId}/end: read_write',
        'PATCH /api/labels/{labelId}: read_write',
        'GET /api/workspaces/{workspaceId}/templates: read',
        'POST /api/workspaces/{workspaceId}/templates: read_write',
        'GET /api/templates/{templateId}: read',
        'PATCH /api/templates/{templateId}: read_write',
        'DELETE /api/templates/{templateId}: read_write',
        'GET /api/workspaces/{workspaceId}/views: read',
        'POST /api/workspaces/{workspaceId}/views: read_write',
        'GET /api/views/{viewId}: read',
        'PATCH /api/views/{viewId}: read_write',
        'DELETE /api/views/{viewId}: read_write',
        'GET /api/workspaces/{workspaceId}/dashboards: read',
        'POST /api/workspaces/{workspaceId}/dashboards: read_write',
        'GET /api/dashboards/{dashboardId}: read',
        'PATCH /api/dashboards/{dashboardId}: read_write',
        'DELETE /api/dashboards/{dashboardId}: read_write',
        'GET /api/workspaces/{workspaceId}/trash: read',
        'POST /api/issues/{issueId}/attachments: read_write',
        'POST /api/workspaces/{workspaceId}/attachments: read_write',
        'GET /api/attachments/{attachmentId}: read',
        'DELETE /api/attachments/{attachmentId}: read_write',
        'POST /api/documents/{documentId}/attachments: read_write',
        'GET /api/documents/{documentId}/versions: read',
        'GET /api/documents/{documentId}/versions/{versionId}: read',
        'GET /api/workspaces/{workspaceId}/documents/trash: read',
        // Projects, teams, their members, moves and label removal.
        'DELETE /api/labels/{labelId}: read_write',
        'POST /api/labels/{labelId}/merge: read_write',
        'POST /api/issues/{idOrKey}/move: read_write',
        'POST /api/workspaces/{workspaceId}/projects: read_write',
        'PUT /api/projects/{projectId}/archive: read_write',
        'DELETE /api/projects/{projectId}/archive: read_write',
        'GET /api/projects/{projectId}/members: read',
        'PUT /api/projects/{projectId}/members/{userId}: read_write',
        'DELETE /api/projects/{projectId}/members/{userId}: read_write',
        'POST /api/workspaces/{workspaceId}/teams: read_write',
        'PATCH /api/workspaces/{workspaceId}/teams/{teamId}: read_write',
        'GET /api/workspaces/{workspaceId}/teams/{teamId}/members: read',
        'PUT /api/workspaces/{workspaceId}/teams/{teamId}/members/{userId}: read_write',
        'DELETE /api/workspaces/{workspaceId}/teams/{teamId}/members/{userId}: read_write',
      ].sort(),
    );
  });
});

describe.runIf(hasTestDatabase)('token reach, against the running API', () => {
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
      for (const scope of ['read', 'read_write'] as const) {
        const created = await tokens.create(world.people[viewer], {
          name: `${viewer} ${scope}`,
          scope,
          expiresInDays: 30,
        });
        made[scope] = created.secret;
      }
      secrets[viewer] = made;
    }
    // Making tokens counts against the creation limit; the tests below count failures only.
    await database.db.delete(rateLimitCounter);
  });
  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());
  const withToken = (viewer: Viewer, scope: ApiTokenScope) => ({ Authorization: `Bearer ${secrets[viewer][scope]}` });
  /** Placeholder values for every path parameter, and an empty body: the guard answers before anything reads them. */
  const send = (route: string, headers: Record<string, string>) => {
    const [method = 'GET', template = ''] = route.split(' ');
    const path = template.replace(/\{[^}]+\}/g, () => uuid7());
    const call = http()[method.toLowerCase() as 'get'](path).set(headers);
    return method === 'GET' ? call : call.send({});
  };

  /** What no refused request may change: the rows that matter and the token bookkeeping. */
  const fingerprint = async () => {
    const { rows } = await database.db.execute<{ name: string; count: string }>(sql`
      select 'change' as name, count(*) from change
      union all select 'workspace', count(*) from workspace
      union all select 'workspace_member', count(*) from workspace_member
      union all select 'invitation', count(*) from invitation
      union all select 'issue', count(*) from issue
      union all select 'project', count(*) from project
      union all select 'session', count(*) from session
      union all select 'api_token', count(*) from api_token
      union all select 'webhook', count(*) from webhook
      union all select 'sign_in_request', count(*) from sign_in_request
      order by 1`);
    return rows;
  };

  const cookieOnly = Object.entries(ROUTES).filter(([, entry]) => entry.reach === 'cookie');

  it.each(cookieOnly.map(([route]) => [route] as const))(
    '%s is 403 for every kind of person with a read_write token, and nothing changes',
    async (route) => {
      const before = await fingerprint();
      for (const viewer of viewers) {
        for (const scope of ['read_write', 'read'] as const) {
          const response = await send(route, withToken(viewer, scope));
          expect(response.status, `${viewer} with a ${scope} token on ${route}`).toBe(403);
          expect(apiErrorSchema.parse(response.body)).toMatchObject({
            code: 'forbidden',
            message: 'This route needs a browser session, not an API token',
          });
        }
      }
      expect(await fingerprint()).toEqual(before);
      // No lookup happened: no failure counted and no use written.
      expect(await database.db.select().from(rateLimitCounter)).toEqual([]);
      expect(await database.db.select().from(apiToken).where(isNotNull(apiToken.lastUsedAt))).toEqual([]);
    },
  );

  it('keeps a person without access to the private project out of every workspace route with a token', async () => {
    for (const viewer of viewers) {
      for (const [route, entry] of cookieOnly) {
        if (!['read', 'owner', 'write'].includes(entry.kind)) continue;
        const response = await send(route, withToken(viewer, 'read_write'));
        expect(response.status, `${viewer} on ${route}`).toBe(403);
        for (const row of world.rows.filter((candidate) => !candidate.to.includes(viewer))) {
          for (const needle of row.needles) expectAbsent(response.text, needle, `${viewer} on ${route}`);
          expectAbsent(response.text, row.id, `${viewer} on ${route}`);
        }
      }
    }
    // The real bodies, not the placeholders: pull and push of the world, as the person who may not see S.
    const pull = await http()
      .post('/api/sync/pull')
      .set(withToken('teamMember', 'read_write'))
      .send(pullBody(world.workspaceId, null));
    expect(pull.status).toBe(403);
    const push = await http()
      .post('/api/sync/push')
      .set(withToken('teamMember', 'read_write'))
      .send({
        protocol_version: 1,
        workspace_id: world.workspaceId,
        client_id: uuid7(),
        mutations: [
          { mutation_id: uuid7(), name: 'issue.set_title', args: { issue_id: world.ids.issueS, title: 'zq-planted' } },
        ],
      });
    expect(push.status).toBe(403);
    expectAbsent(push.text, 'zq-', 'the answer to a refused push');
  });

  it('opens GET /api/auth/me and GET /api/tokens/self to a token of either scope, as the token’s owner', async () => {
    for (const viewer of viewers) {
      for (const scope of ['read', 'read_write'] as const) {
        const me = await http().get('/api/auth/me').set(withToken(viewer, scope));
        expect(me.status, `${viewer} ${scope} on /api/auth/me`).toBe(200);
        expect(me.body.user.id).toBe(world.people[viewer]);
        const self = await http().get('/api/tokens/self').set(withToken(viewer, scope));
        expect(self.status, `${viewer} ${scope} on /api/tokens/self`).toBe(200);
        expect(self.body).toMatchObject({ name: `${viewer} ${scope}`, scope });
        expect(Object.keys(self.body).sort()).toEqual([
          'createdAt',
          'expiresAt',
          'id',
          'lastUsedAt',
          'name',
          'scope',
          'workspace',
        ]);
        expect(self.text).not.toContain(secrets[viewer][scope]);
      }
    }
  });

  it('POST /api/tokens, GET /api/tokens and DELETE /api/tokens/{tokenId} are 403 for a token, and GET /api/tokens/self is its own metadata', async () => {
    const before = await fingerprint();
    const [own] = await database.db.select().from(apiToken).where(eq(apiToken.name, 'owner read_write'));
    const auth = withToken('owner', 'read_write');
    for (const call of [
      http().post('/api/tokens').set(auth).send({ name: 'minted', scope: 'read_write', expiresInDays: 365 }),
      http().get('/api/tokens').set(auth),
      http().delete(`/api/tokens/${own?.id}`).set(auth),
    ]) {
      expect((await call).status).toBe(403);
    }
    expect(await fingerprint()).toEqual(before);
    const self = await http().get('/api/tokens/self').set(auth);
    expect(self.body.id).toBe(own?.id);
  });

  it('does not let a token of one person see another’s: /api/tokens/self is the caller’s own', async () => {
    const [owner] = await database.db.select().from(apiToken).where(eq(apiToken.name, 'owner read'));
    const self = await http().get('/api/tokens/self').set(withToken('stranger', 'read'));
    expect(self.body.id).not.toBe(owner?.id);
    expect(self.body.name).toBe('stranger read');
  });
});
