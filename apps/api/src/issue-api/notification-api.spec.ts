import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  type ApiTokenScope,
  apiErrorSchema,
  markNotificationsReadResultSchema,
  type NotificationPage,
  notificationPageSchema,
} from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { change, notification, notificationPreference, rateLimitCounter } from '../database/schema.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createNotification,
  createNotificationPreference,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { setCounts } from '../test/rate-limit.js';
import { API_WRITE_LIMIT } from './issue-writer.service.js';

// The Inbox endpoints (#439): the contract of the two routes. Who may see what is in
// `leak-suite/issue-api-paths.spec.ts`, which tests the same routes as every kind of person.

describe.runIf(hasTestDatabase)('notification endpoints', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let openIssue: { id: string; key: string; title: string };
  let secretIssueId: string;
  let owner: string;
  let member: string;
  let other: string;
  let outsider: string;
  const tokens = {} as Record<string, string>;
  let clock = Date.UTC(2031, 0, 1);

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    const workspace = await createWorkspace(db, { name: 'Inbox workspace' });
    workspaceId = workspace.id;
    owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId, name: 'Inbox team' });
    const open = await createProject(db, { teamId: team.id, prefix: 'INB', name: 'Open project' });
    const secret = await createProject(db, {
      teamId: team.id,
      prefix: 'SEC',
      name: 'Secret project',
      access: 'private',
    });
    member = (await createTeamMember(db, { teamId: team.id })).userId;
    other = (await createTeamMember(db, { teamId: team.id })).userId;
    const issue = await createIssue(db, { projectId: open.id, title: 'Inbox issue', creatorId: owner });
    openIssue = { id: issue.id, key: `INB-${issue.number}`, title: 'Inbox issue' };
    secretIssueId = (await createIssue(db, { projectId: secret.id, title: 'Secret issue', creatorId: owner })).id;
    otherWorkspaceId = (await createWorkspace(db, { name: 'Other workspace' })).id;
    outsider = (await createUser(db)).id;
    const service = app.get(ApiTokenService);
    for (const [name, userId] of [
      ['owner', owner],
      ['member', member],
      ['other', other],
      ['outsider', outsider],
    ] as const) {
      for (const scope of ['read', 'read_write'] as const) {
        tokens[`${name}:${scope}`] = (
          await service.create(userId, { name: `${name} ${scope}`, scope, expiresInDays: 30 })
        ).secret;
      }
    }
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    await database.db.delete(rateLimitCounter);
    // Every test starts with an empty Inbox of its own: rows are made per test, so none depends on another.
    await database.db.delete(notification);
  });

  const http = () => request(app.getHttpServer());
  const bearer = (who: string, scope: ApiTokenScope) => ({ Authorization: `Bearer ${tokens[`${who}:${scope}`]}` });
  const list = (query = '', who = 'member', id = workspaceId) =>
    http().get(`/api/workspaces/${id}/notifications${query}`).set(bearer(who, 'read'));
  const markRead = (body: object, who = 'member', scope: ApiTokenScope = 'read_write') =>
    http().post('/api/notifications/read').set(bearer(who, scope)).send(body);
  /** A notification for `userId` about `issueId`, each a minute later than the last, so the order is known. */
  const note = async (userId: string, overrides: Partial<typeof notification.$inferInsert> = {}) => {
    clock += 60_000;
    return createNotification(database.db, {
      issueId: openIssue.id,
      userId,
      actorId: owner,
      type: 'status_changed',
      data: { from: 'todo', to: 'done' },
      createdAt: new Date(clock),
      ...overrides,
    });
  };
  const idsOf = (page: NotificationPage) => page.items.map((item) => item.id);

  describe('GET /api/workspaces/{workspaceId}/notifications', () => {
    it('lists the caller’s own notifications with the issue, the actor and what the type carries, and nobody else’s', async () => {
      const mine = await note(member, {
        type: 'commented',
        commentId: '0193f500-0000-7000-8000-00000000c0de',
        data: {},
      });
      await note(other);
      const response = await list();
      expect(response.status).toBe(200);
      const page = notificationPageSchema.parse(response.body);
      expect(page.next_cursor).toBeNull();
      expect(page.items).toEqual([
        {
          id: mine.id,
          type: 'commented',
          issue: { id: openIssue.id, key: openIssue.key, title: 'Inbox issue', status: 'backlog' },
          actor: { id: owner, name: expect.any(String) },
          comment_id: '0193f500-0000-7000-8000-00000000c0de',
          data: {},
          read_at: null,
          created_at: new Date(clock - 60_000).toISOString(),
        },
      ]);
      expect(response.headers['cache-control']).toBe('no-store');
      // The same call as the other person gives theirs.
      expect(idsOf(notificationPageSchema.parse((await list('', 'other')).body))).toHaveLength(1);
    });

    it('lists the archive, and only it, with archived=true', async () => {
      const kept = await note(member);
      const archived = await note(member, { readAt: new Date(clock), archivedAt: new Date(clock) });
      await note(member, { issueId: secretIssueId, archivedAt: new Date(clock) });
      await note(other, { archivedAt: new Date(clock) });
      const idsFrom = async (query: string) => idsOf(notificationPageSchema.parse((await list(query)).body));
      expect(await idsFrom('?archived=true')).toEqual([archived.id]);
      expect(await idsFrom('?archived=false')).toEqual([kept.id]);
      expect(await idsFrom('')).toEqual([kept.id]);
      expect((await list('?archived=yes')).status).toBe(400);
    });

    it('lists unread first and read after, each newest first', async () => {
      const oldRead = await note(member, { readAt: new Date(clock) });
      const oldUnread = await note(member);
      const newRead = await note(member, { readAt: new Date(clock + 1) });
      const newUnread = await note(member);
      const page = notificationPageSchema.parse((await list()).body);
      expect(idsOf(page)).toEqual([newUnread.id, oldUnread.id, newRead.id, oldRead.id]);
      expect(page.items.map((item) => item.read_at === null)).toEqual([true, true, false, false]);
    });

    it('keeps read and unread together by time with order=newest, across pages', async () => {
      const made: string[] = [];
      for (let index = 0; index < 5; index++)
        made.push((await note(member, index % 2 ? { readAt: new Date(clock) } : {})).id);
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let pages = 0; pages < 10; pages++) {
        const response = await list(`?order=newest&limit=2${cursor ? `&cursor=${cursor}` : ''}`);
        expect(response.status).toBe(200);
        const page = notificationPageSchema.parse(response.body);
        seen.push(...idsOf(page));
        cursor = page.next_cursor;
        if (!cursor) break;
      }
      expect(seen).toEqual([...made].reverse());
      expect((await list('?order=oldest')).status).toBe(400);
    });

    it('pages with a cursor through both groups, once each, and ends with a null cursor', async () => {
      const made: string[] = [];
      for (let index = 0; index < 5; index++)
        made.push((await note(member, index < 2 ? { readAt: new Date(clock) } : {})).id);
      const expected = [made[4], made[3], made[2], made[1], made[0]];
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let pages = 0; pages < 10; pages++) {
        const response = await list(`?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
        expect(response.status).toBe(200);
        const page = notificationPageSchema.parse(response.body);
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...idsOf(page));
        cursor = page.next_cursor;
        if (!cursor) break;
      }
      expect(seen).toEqual(expected);
      expect(cursor).toBeNull();
    });

    it('lists only what the Inbox shows: a type whose in-app switch is off is left out, and listed again when it is on', async () => {
      const db = database.db;
      const assigned = await note(member, { type: 'assigned', data: {} });
      const commented = await note(member, { type: 'commented', data: {} });
      // Nothing set: every type is in-app on (P11).
      expect(idsOf(notificationPageSchema.parse((await list()).body))).toEqual([commented.id, assigned.id]);
      // In-app off, email on: the row exists for the email digest only.
      const setting = await createNotificationPreference(db, {
        userId: member,
        workspaceId,
        type: 'commented',
        inApp: false,
        email: true,
      });
      expect(idsOf(notificationPageSchema.parse((await list()).body))).toEqual([assigned.id]);
      // The switch of another person, of another type or of another workspace changes nothing.
      await createNotificationPreference(db, { userId: other, workspaceId, type: 'assigned', inApp: false });
      await createNotificationPreference(db, { userId: member, workspaceId, type: 'mentioned', inApp: false });
      expect(idsOf(notificationPageSchema.parse((await list()).body))).toEqual([assigned.id]);
      await db.update(notificationPreference).set({ inApp: true }).where(eq(notificationPreference.id, setting.id));
      expect(idsOf(notificationPageSchema.parse((await list()).body))).toEqual([commented.id, assigned.id]);
    });

    it('lists the notifications of this workspace only, and never one about an issue the caller can not see', async () => {
      const visible = await note(member);
      await note(member, { issueId: secretIssueId });
      const elsewhere = await createIssue(database.db, {
        projectId: (await createProject(database.db, { workspaceId: otherWorkspaceId })).id,
      });
      await note(member, { issueId: elsewhere.id, workspaceId: otherWorkspaceId });
      const response = await list();
      expect(idsOf(notificationPageSchema.parse(response.body))).toEqual([visible.id]);
      expect(response.text).not.toContain('Secret');
      expect(response.text).not.toContain('SEC-');
    });

    it('answers 400 to a limit or a cursor that is not valid, and 404 to someone who is not a member', async () => {
      await note(member);
      for (const query of ['?limit=0', '?limit=101', '?limit=x', '?cursor=', '?cursor=abc', '?unknown=1']) {
        const response = await list(query);
        expect(response.status, query).toBe(400);
      }
      // A cursor that is well formed JSON but names another shape of key is refused before it reaches the database.
      const forged = Buffer.from(JSON.stringify({ g: 0, t: "1'; drop table notification; --", id: 'x' })).toString(
        'base64url',
      );
      expect((await list(`?cursor=${forged}`)).status).toBe(400);
      const outside = await list('', 'outsider');
      expect(outside.status).toBe(404);
      expect(apiErrorSchema.parse(outside.body).code).toBe('not_found');
      expect((await list('', 'member', otherWorkspaceId)).status).toBe(404);
      expect((await http().get(`/api/workspaces/${workspaceId}/notifications`)).status).toBe(401);
    });
  });

  describe('POST /api/notifications/read', () => {
    const stored = async (id: string) =>
      (await database.db.select({ readAt: notification.readAt }).from(notification).where(eq(notification.id, id)))[0]
        ?.readAt;

    it('marks the named notifications read, once, and tells how many it changed', async () => {
      const first = await note(member);
      const second = await note(member);
      const untouched = await note(member);
      const response = await markRead({ ids: [first.id, second.id] });
      expect(response.status).toBe(200);
      expect(markNotificationsReadResultSchema.parse(response.body)).toEqual({ marked_read: 2 });
      expect(await stored(first.id)).not.toBeNull();
      expect(await stored(second.id)).not.toBeNull();
      expect(await stored(untouched.id)).toBeNull();
      // Again: nothing to change, and no change row for the web app.
      const changes = async () =>
        (await database.db.select().from(change).where(eq(change.workspaceId, workspaceId))).length;
      const before = await changes();
      expect(markNotificationsReadResultSchema.parse((await markRead({ ids: [first.id] })).body)).toEqual({
        marked_read: 0,
      });
      expect(await changes()).toBe(before);
      // The list now has them after the unread one, with read_at set.
      const page = notificationPageSchema.parse((await list()).body);
      expect(page.items.map((item) => [item.id, item.read_at !== null])).toEqual([
        [untouched.id, false],
        [second.id, true],
        [first.id, true],
      ]);
    });

    it('writes a change for the person’s own devices, so the web app’s Inbox sees it', async () => {
      const mine = await note(member);
      const before = (await database.db.select().from(change).where(eq(change.workspaceId, workspaceId))).length;
      await markRead({ ids: [mine.id] });
      const rows = await database.db.select().from(change).where(eq(change.workspaceId, workspaceId));
      expect(rows.length).toBe(before + 1);
    });

    it('marks every unread notification of the person in the workspace with all and workspace_id, and no other person’s', async () => {
      const a = await note(member);
      const b = await note(member, { readAt: new Date(clock) });
      const theirs = await note(other);
      const response = await markRead({ all: true, workspace_id: workspaceId });
      expect(response.status).toBe(200);
      expect(markNotificationsReadResultSchema.parse(response.body)).toEqual({ marked_read: 1 });
      expect(await stored(a.id)).not.toBeNull();
      expect(await stored(b.id)).not.toBeNull();
      expect(await stored(theirs.id)).toBeNull();
      expect(
        markNotificationsReadResultSchema.parse((await markRead({ all: true, workspace_id: workspaceId })).body),
      ).toEqual({
        marked_read: 0,
      });
    });

    it('leaves a notification unread that the Inbox does not list (in-app off, email on), and does not count it, as the web app’s "mark all" does (#491)', async () => {
      await createNotificationPreference(database.db, {
        userId: member,
        workspaceId,
        type: 'status_changed',
        inApp: false,
        email: true,
      });
      const emailOnly = await note(member);
      expect((await list()).body.items).toEqual([]);
      expect((await markRead({ all: true, workspace_id: workspaceId })).body).toEqual({ marked_read: 0 });
      expect(await stored(emailOnly.id)).toBeNull();

      // Turned back on, the row is an Inbox item, listed and part of "all".
      await database.db
        .update(notificationPreference)
        .set({ inApp: true })
        .where(and(eq(notificationPreference.userId, member), eq(notificationPreference.type, 'status_changed')));
      expect((await markRead({ all: true, workspace_id: workspaceId })).body).toEqual({ marked_read: 1 });
      expect(await stored(emailOnly.id)).not.toBeNull();
    });

    it('skips what is not the caller’s to touch, and answers it exactly as it answers an id that does not exist', async () => {
      const mine = await note(member);
      const theirs = await note(other);
      const hidden = await note(member, { issueId: secretIssueId });
      const missing = '0193f500-0000-7000-8000-00000000dead';
      const none = await markRead({ ids: [missing] });
      const foreign = await markRead({ ids: [theirs.id, hidden.id, missing] });
      expect(foreign.status).toBe(200);
      expect(foreign.body).toEqual(none.body);
      expect(foreign.body).toEqual({ marked_read: 0 });
      expect(await stored(theirs.id)).toBeNull();
      expect(await stored(hidden.id)).toBeNull();
      // Named together with an id of their own, the own one is marked and the rest still count for nothing.
      const mixed = await markRead({ ids: [theirs.id, mine.id, hidden.id] });
      expect(mixed.body).toEqual({ marked_read: 1 });
      expect(await stored(mine.id)).not.toBeNull();
      expect(await stored(theirs.id)).toBeNull();
    });

    it('answers 404 for all in a workspace the caller is not a member of, and touches nothing', async () => {
      const mine = await note(member);
      for (const id of [otherWorkspaceId, '0193f500-0000-7000-8000-00000000dead']) {
        const response = await markRead({ all: true, workspace_id: id });
        expect(response.status).toBe(404);
        expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
      }
      expect((await markRead({ all: true, workspace_id: workspaceId }, 'outsider')).status).toBe(404);
      expect(await stored(mine.id)).toBeNull();
      // Ids of an outsider who names someone's notification: the same empty answer as anywhere.
      expect((await markRead({ ids: [mine.id] }, 'outsider')).body).toEqual({ marked_read: 0 });
      expect(await stored(mine.id)).toBeNull();
    });

    it('answers 400 to a body that is not valid, and 403 to a read token, which changes nothing', async () => {
      const mine = await note(member);
      const bodies: object[] = [
        {},
        { ids: [] },
        { ids: [mine.id], all: true, workspace_id: workspaceId },
        { all: true },
        { all: false, workspace_id: workspaceId },
        { ids: [mine.id], workspace_id: workspaceId },
        { ids: ['not-a-uuid'] },
        { ids: [mine.id, mine.id] },
        {
          ids: Array.from({ length: 101 }, (_, index) => `0193f500-0000-7000-8000-${String(index).padStart(12, '0')}`),
        },
        { ids: [mine.id], extra: 1 },
      ];
      for (const body of bodies) {
        expect((await markRead(body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
      }
      const readOnly = await markRead({ ids: [mine.id] }, 'member', 'read');
      expect(readOnly.status).toBe(403);
      expect(apiErrorSchema.parse(readOnly.body).message).toBe('This API token can only read');
      expect(await stored(mine.id)).toBeNull();
      expect(
        (
          await http()
            .post('/api/notifications/read')
            .send({ ids: [mine.id] })
        ).status,
      ).toBe(401);
    });

    it('is limited like every write of a token: past the limit it answers 429', async () => {
      const mine = await note(member);
      const attempt = () => markRead({ ids: [mine.id] });
      expect((await attempt()).status).toBe(200);
      // Not request by request: the windows are fixed, so the whole limit could straddle two and reach it in neither.
      await setCounts(database.db, API_WRITE_LIMIT, API_WRITE_LIMIT.limit - 1);
      expect((await attempt()).status).toBe(200);

      await setCounts(database.db, API_WRITE_LIMIT, API_WRITE_LIMIT.limit);
      expect((await attempt()).status).toBe(429);
    });
  });
});

// The contract of the two routes in the committed `openapi.json` (generated from the code; `app.spec.ts` fails when it is stale).
describe('the notification endpoints in the OpenAPI contract', () => {
  interface Operation {
    responses: Record<string, { content?: { 'application/json'?: { schema?: unknown } } }>;
    parameters?: { name: string; in: string }[];
    requestBody?: { content: { 'application/json': { schema: unknown } } };
  }
  const contract = JSON.parse(readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8')) as {
    paths: Record<string, Record<string, Operation>>;
  };

  it.each([
    ['get', '/api/workspaces/{workspaceId}/notifications', false],
    ['post', '/api/notifications/read', true],
  ] as const)(
    'documents %s %s with a 200 answer schema, its errors and no idempotency key',
    (method, path, hasBody) => {
      const operation = contract.paths[path]?.[method];
      expect(operation, 'is in openapi.json').toBeDefined();
      expect(
        operation?.responses['200']?.content?.['application/json']?.schema,
        'the answer has a schema',
      ).toBeDefined();
      expect(Boolean(operation?.requestBody?.content['application/json']?.schema), 'the request body').toBe(hasBody);
      for (const status of method === 'get' ? ['400', '401', '404'] : ['400', '401', '403', '429']) {
        expect(operation?.responses[status], `the ${status}`).toBeDefined();
      }
      expect(operation?.responses.default, 'the error body').toBeDefined();
      expect(operation?.parameters?.some((parameter) => parameter.name === 'Idempotency-Key')).toBeFalsy();
    },
  );
});
