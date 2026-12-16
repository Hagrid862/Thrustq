import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, groupCollapse } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createGroupCollapse, createWorkspaceMember } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `preference.set_group_collapsed` (#449; P6; group-collapse-state.md) through the real endpoint: the person's own row per
// status, in the user scope. Who receives the row is in the leak suite and `change-scope.spec.ts`.

let counter = 0;
const uuid7 = () => `0193f800-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('preference.set_group_collapsed', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
  });

  afterAll(() => app?.close());

  const newPerson = async () =>
    (await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id })).userId;
  const run = async (userId: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutations: MutationEnvelope[] = [{ mutation_id: uuid7(), name: 'preference.set_group_collapsed', args }];
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    const [result] = parsed.results;
    if (!result) throw new Error('expected one result');
    return result;
  };
  const applied = { mutation_id: expect.any(String), status: 'applied', result: {} };
  const rows = (userId: string) =>
    database.db.select().from(groupCollapse).where(eq(groupCollapse.userId, userId)).orderBy(asc(groupCollapse.status));
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));

  it('is offline in the registry', async () => {
    const { mutationRegistry } = await import('@thrustq/shared');
    expect(mutationRegistry.get('preference.set_group_collapsed').online).toBe(false);
  });

  it('makes the person’s row, then flips it, one upsert in their user scope each, and no Activity', async () => {
    const person = await newPerson();
    const activityBefore = await database.db.select().from(activityEvent);

    expect(await run(person, { status: 'backlog', collapsed: true })).toMatchObject(applied);
    const [made] = await rows(person);
    expect(made).toMatchObject({ status: 'backlog', collapsed: true, workspaceId: fixture.workspace.id });
    expect(await run(person, { status: 'backlog', collapsed: false })).toMatchObject(applied);
    expect(await rows(person)).toMatchObject([{ id: made?.id, collapsed: false }]);

    const written = await changesOf(made?.id ?? '');
    expect(
      written.map(({ entity, op, userId, projectId, teamId, refProjectId }) => ({
        entity,
        op,
        userId,
        projectId,
        teamId,
        refProjectId,
      })),
    ).toEqual(
      Array(2).fill({
        entity: 'group_collapse',
        op: 'upsert',
        userId: person,
        projectId: null,
        teamId: null,
        refProjectId: null,
      }),
    );
    expect(await database.db.select().from(activityEvent)).toHaveLength(activityBefore.length);
  });

  it('keeps one row per status: two groups are two rows that never touch each other', async () => {
    const person = await newPerson();
    await run(person, { status: 'todo', collapsed: true });
    await run(person, { status: 'done', collapsed: false });
    expect((await rows(person)).map(({ status, collapsed }) => ({ status, collapsed }))).toEqual([
      { status: 'done', collapsed: false },
      { status: 'todo', collapsed: true },
    ]);
  });

  it('is a no-op, writing no change, when the row already has the value', async () => {
    const person = await newPerson();
    const existing = await createGroupCollapse(database.db, {
      userId: person,
      workspaceId: fixture.workspace.id,
      status: 'in_review',
      collapsed: true,
    });
    expect(await run(person, { status: 'in_review', collapsed: true })).toMatchObject(applied);
    expect(await changesOf(existing.id)).toEqual([]);
    expect(await rows(person)).toEqual([existing]);
  });

  it('sets only the person’s own row: another person’s row for the same status stays as it was', async () => {
    const person = await newPerson();
    const someoneElse = fixture.viewers.nonMember.actor.userId;
    const other = await createGroupCollapse(database.db, {
      userId: someoneElse,
      workspaceId: fixture.workspace.id,
      status: 'backlog',
      collapsed: true,
    });
    expect(await run(person, { status: 'backlog', collapsed: false })).toMatchObject(applied);
    expect((await database.db.select().from(groupCollapse).where(eq(groupCollapse.id, other.id)))[0]).toEqual(other);
    expect(await changesOf(other.id)).toEqual([]);
    expect(await rows(person)).toHaveLength(1);
  });

  it('refuses a person in the arguments, an unknown status and a missing value, and writes nothing', async () => {
    const person = await newPerson();
    const bad = [
      { status: 'backlog', collapsed: true, user_id: fixture.viewers.owner.actor.userId },
      { status: 'backlog', collapsed: true, workspace_id: fixture.workspace.id },
      { status: 'open', collapsed: true },
      { status: 'backlog' },
      { status: 'backlog', collapsed: 'yes' },
    ];
    for (const args of bad) {
      expect(await run(person, args), JSON.stringify(args)).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
    }
    expect(await rows(person)).toEqual([]);
  });
});
