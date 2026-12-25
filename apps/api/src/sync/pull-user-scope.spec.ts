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
  favorite,
  groupCollapse,
  issueReminder,
  issueSubscription,
  notification,
  notificationPreference,
} from '../database/schema.js';
import { recordQueries, type SentQuery } from '../test/budget.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createInitiative,
  createIssue,
  createPageNotification,
  createPageSubscription,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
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
  /** Ben's rows in another workspace of theirs: visible to them, but not part of this workspace's pull. */
  const elsewhere = new Map<SyncEntity, string>();
  // Inserted the larger id first, so only the `order by` of the read puts them in ascending order.
  const collapses = ['ffffffff-ffff-7fff-bfff-ffffffffffff', '00000000-0000-7000-8000-000000000001'] as const;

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
    await seedUserScope(workspaceId, team.defaultProjectId, ids);
    await db
      .insert(groupCollapse)
      .values({ id: collapses[1], workspaceId, userId: ben, status: 'todo', collapsed: true });

    const other = (await createWorkspace(db)).id;
    const otherTeam = await createTeam(db, { workspaceId: other });
    await createWorkspaceMember(db, { workspaceId: other, userId: ben });
    await createTeamMember(db, { teamId: otherTeam.id, userId: ben });
    await seedUserScope(other, otherTeam.defaultProjectId, elsewhere);
  }, 60_000);

  afterAll(() => app?.close());

  /** One row of Ben's of every user-scope entity in `workspace`, their ids put into `into`. */
  async function seedUserScope(workspace: string, projectId: string, into: Map<SyncEntity, string>) {
    const issueId = (await createIssue(database.db, { projectId })).id;
    const { id: initiativeId } = await createInitiative(database.db, { workspaceId: workspace, creatorId: ben });
    const about = { userId: ben, workspaceId: workspace, initiativeId };
    const news = await createPageNotification(database.db, { ...about, type: 'initiative_updated' });
    into.set('page_notification', news.id);
    into.set('page_subscription', (await createPageSubscription(database.db, about)).id);
    await database.db.transaction(async (tx) => {
      const own = { userId: ben, issueId };
      const [marker] = await tx
        .insert(assignmentMarker)
        .values({ ...own, assignedAt: new Date('2026-01-02T03:04:05.006Z') })
        .returning({ id: assignmentMarker.id });
      const [note] = await tx
        .insert(notification)
        // Microseconds and a whole second: what the database keeps is finer than the wire.
        .values({
          ...own,
          workspaceId: workspace,
          actorId: ben,
          type: 'assigned',
          data: { from: 'todo', n: [1, null] },
        })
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
        .values({ workspaceId: workspace, userId: ben, type: 'assigned', inApp: true, email: false })
        .returning({ id: notificationPreference.id });
      // Only this workspace gets the larger of the two fixed ids, see `collapses`.
      const [collapse] = await tx
        .insert(groupCollapse)
        .values({
          ...(into === ids ? { id: collapses[0] } : {}),
          workspaceId: workspace,
          userId: ben,
          status: 'done',
          collapsed: true,
        })
        .returning({ id: groupCollapse.id });
      into.set('assignment_marker', marker?.id as string);
      into.set('notification', note?.id as string);
      into.set('issue_subscription', subscription?.id as string);
      const [reminder] = await tx
        .insert(issueReminder)
        .values({ ...own, workspaceId: workspace, remindAt: new Date('2099-01-01T09:00:00.000Z') })
        .returning({ id: issueReminder.id });
      into.set('issue_reminder', reminder?.id as string);
      into.set('notification_preference', preference?.id as string);
      into.set('group_collapse', collapse?.id as string);
      const [kept] = await tx
        .insert(favorite)
        .values({ workspaceId: workspace, userId: ben, kind: 'issue', targetId: issueId, position: 1 })
        .returning({ id: favorite.id });
      into.set('favorite', kept?.id as string);
    });
  }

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

  it('leaves out their rows of another workspace', async () => {
    const { answer } = await pull({ cursor: null, held: { teams: [], projects: [] } });

    const sent = new Set(answer.changes.map((change) => change.id));
    for (const [entity, id] of elsewhere) expect(sent.has(id), entity).toBe(false);
  });

  it('sends the rows of one entity ascending by id', async () => {
    const { answer } = await pull({ cursor: null, held: { teams: [], projects: [] } });

    const sent = answer.changes.filter((change) => change.entity === 'group_collapse').map((change) => change.id);
    expect(sent).toEqual([collapses[1], collapses[0]]);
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
