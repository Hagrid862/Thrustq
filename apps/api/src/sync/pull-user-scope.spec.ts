import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type PullResponse, pullResponseSchema, type SyncEntity } from '@thrustq/shared';
import { getTableName, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import {
  assignmentMarker,
  groupCollapse,
  issueSubscription,
  notification,
  notificationPreference,
} from '../database/schema.js';
import { recordQueries, type SentQuery } from '../test/budget.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createIssue, createTeam, createTeamMember, createWorkspace } from '../test/factories.js';
import { userScopeEntities } from './change-scope.js';
import { changes } from './change-writer.js';
import { readWireRows, syncTableOf } from './sync-rows.js';

// The pull reads the whole user scope with one statement (#484). Those rows travel as JSON, so they are compared here
// with the same rows read column by column, as every other entity is read.

describe.runIf(hasTestDatabase)('pull: the user scope in one read', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let ben: string;
  const ids = new Map<SyncEntity, string>();

  beforeAll(async () => {
    // A session that isn't in UTC: a timestamp in the JSON then has another offset, and must still arrive in UTC.
    const name = new URL(database.url).pathname.slice(1);
    await database.db.execute(sql.raw(`alter database "${name}" set timezone = 'Asia/Kolkata'`));
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();

    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    const team = await createTeam(db, { workspaceId });
    ben = (await createTeamMember(db, { teamId: team.id })).userId;
    const issueId = (await createIssue(db, { projectId: team.defaultProjectId })).id;

    await db.transaction(async (tx) => {
      const own = { userId: ben, issueId };
      const [marker] = await tx
        .insert(assignmentMarker)
        .values({ ...own, assignedAt: new Date('2026-01-02T03:04:05.006Z') })
        .returning({ id: assignmentMarker.id });
      const [note] = await tx
        .insert(notification)
        // Microseconds and a whole second: what the database keeps is finer than the wire.
        .values({ ...own, workspaceId, actorId: ben, type: 'assigned', data: { from: 'todo', n: [1, null] } })
        .returning({ id: notification.id });
      await tx.execute(
        sql`update notification set created_at = '2026-01-02 03:04:05.999999+00' where id = ${note?.id}`,
      );
      const [subscription] = await tx
        .insert(issueSubscription)
        .values({ ...own, subscribed: true })
        .returning({ id: issueSubscription.id });
      const [preference] = await tx
        .insert(notificationPreference)
        .values({ workspaceId, userId: ben, type: 'assigned', inApp: true, email: false })
        .returning({ id: notificationPreference.id });
      const [collapse] = await tx
        .insert(groupCollapse)
        .values({ workspaceId, userId: ben, status: 'done', collapsed: true })
        .returning({ id: groupCollapse.id });
      ids.set('assignment_marker', marker?.id as string);
      ids.set('notification', note?.id as string);
      ids.set('issue_subscription', subscription?.id as string);
      ids.set('notification_preference', preference?.id as string);
      ids.set('group_collapse', collapse?.id as string);
    });
  }, 60_000);

  afterAll(() => app?.close());

  async function pull(body: Record<string, unknown>) {
    const recorder = recordQueries();
    let response: request.Response;
    try {
      response = await request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, ben)
        .send({ protocol_version: 1, workspace_id: workspaceId, ...body });
    } finally {
      recorder.stop();
    }
    expect(response.status, JSON.stringify(response.body).slice(0, 500)).toBe(200);
    const answer: PullResponse = pullResponseSchema.parse(response.body);
    if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
    return { answer, queries: recorder.queries };
  }

  /** The statements that read a table of the user scope. */
  const readingUserScope = (queries: readonly SentQuery[]) =>
    queries.filter((query) =>
      userScopeEntities.some((entity) => query.text.includes(`from "${getTableName(syncTableOf(entity))}"`)),
    );

  async function expectSameRows(answer: Extract<PullResponse, { type: 'changes' }>) {
    for (const [entity, id] of ids) {
      const sent = answer.changes.find((change) => change.entity === entity && change.id === id);
      const read = (await readWireRows(database.db, entity, [id])).get(id);
      expect(sent, entity).toEqual({ entity, id, op: 'upsert', row: read });
    }
  }

  it('covers every entity of the user scope', () => {
    expect([...ids.keys()].sort()).toEqual([...userScopeEntities].sort());
  });

  let cursor = '';
  let held = { teams: [] as string[], projects: [] as string[] };

  it('snapshots them with one statement, the rows as a plain read gives them', async () => {
    const { answer, queries } = await pull({ cursor: null, held });
    cursor = answer.cursor;
    held = { teams: answer.bootstrap.teams, projects: answer.bootstrap.projects };

    await expectSameRows(answer);
    expect(readingUserScope(queries)).toHaveLength(1);
  });

  it('reads their changes with one statement for the rows and one for the scopes', async () => {
    await database.db.transaction(async (tx) => {
      for (const [entity, id] of ids) await changes.upsert(tx, entity, [id]);
    });

    const { answer, queries } = await pull({ cursor, held });

    expect(answer.changes).toHaveLength(ids.size);
    await expectSameRows(answer);
    expect(readingUserScope(queries)).toHaveLength(2);
  });
});
