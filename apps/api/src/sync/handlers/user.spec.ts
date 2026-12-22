import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  mutationRegistry,
  pullResponseSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, user, workspaceMember } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createUser, createWorkspace, createWorkspaceMember } from '../../test/factories.js';

// `user.set_name` (#585) through the real endpoints: the person's own display name, written to every workspace they are
// or were a member of, so everybody who holds their `user` row gets it with a pull.

let counter = 0;
const uuid7 = () => `0193f800-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('user.set_name', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  /** A person with no name, as sign-in makes them, in a new workspace with one colleague. */
  async function setup() {
    const workspace = await createWorkspace(database.db);
    const person = await createUser(database.db, { name: null });
    const colleague = await createUser(database.db);
    for (const { id } of [person, colleague]) {
      await createWorkspaceMember(database.db, { workspaceId: workspace.id, userId: id });
    }
    return { workspaceId: workspace.id, person: person.id, colleague: colleague.id };
  }

  const post = (path: 'push' | 'pull', userId: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/sync/${path}`)
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, ...body });

  const run = async (workspaceId: string, userId: string, args: object): Promise<MutationResultEntry> => {
    const mutations = [{ mutation_id: uuid7(), name: 'user.set_name', args } as MutationEnvelope];
    const response = await post('push', userId, { workspace_id: workspaceId, client_id: uuid7(), mutations }).expect(
      200,
    );
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    const [result] = parsed.results;
    if (!result) throw new Error('expected one result');
    return result;
  };

  const applied = { status: 'applied', result: {} };
  const nameOf = async (userId: string) =>
    (await database.db.select({ name: user.name }).from(user).where(eq(user.id, userId)))[0]?.name;
  const changesOf = (userId: string) =>
    database.db.select().from(change).where(eq(change.entityId, userId)).orderBy(asc(change.workspaceId));

  it('is online in the registry, like the other renames', () => {
    expect(mutationRegistry.get('user.set_name')?.online).toBe(true);
  });

  it('sets the name trimmed, then changes it, and a colleague pulls it, with no Activity', async () => {
    const { workspaceId, person, colleague } = await setup();
    const activityBefore = await database.db.select().from(activityEvent);
    const pulledName = async () => {
      const response = await post('pull', colleague, {
        workspace_id: workspaceId,
        cursor: null,
        held: { teams: [], projects: [] },
      }).expect(200);
      const body = pullResponseSchema.parse(response.body);
      if (body.type !== 'changes') throw new Error('expected changes');
      return body.changes.find((entry) => entry.entity === 'user' && entry.id === person);
    };

    expect(await run(workspaceId, person, { name: '  Ada Lovelace  ' })).toMatchObject(applied);
    expect(await nameOf(person)).toBe('Ada Lovelace');
    expect(await pulledName()).toMatchObject({ op: 'upsert', row: { name: 'Ada Lovelace' } });

    expect(await run(workspaceId, person, { name: 'Ada King' })).toMatchObject(applied);
    expect(await pulledName()).toMatchObject({ op: 'upsert', row: { name: 'Ada King' } });
    expect(await database.db.select().from(activityEvent)).toHaveLength(activityBefore.length);
  });

  it('writes one change in every workspace the person is or was in, and none anywhere else', async () => {
    const { workspaceId, person } = await setup();
    const second = await createWorkspaceMember(database.db, { userId: person });
    const left = await createWorkspaceMember(database.db, { userId: person, removedAt: new Date() });
    await createWorkspaceMember(database.db);

    expect(await run(workspaceId, person, { name: 'Ada Lovelace' })).toMatchObject(applied);
    const written = await changesOf(person);
    expect(written.map((row) => row.workspaceId)).toEqual([workspaceId, second.workspaceId, left.workspaceId].sort());
    for (const row of written) {
      expect(row).toMatchObject({ entity: 'user', op: 'upsert', userId: null, teamId: null, projectId: null });
    }
  });

  it('is a no-op, writing no change, when the name is already that', async () => {
    const { workspaceId, person } = await setup();
    await run(workspaceId, person, { name: 'Ada' });
    expect(await run(workspaceId, person, { name: ' Ada ' })).toMatchObject(applied);
    expect(await changesOf(person)).toHaveLength(1);
  });

  it('refuses no name, a long one, a second line and a person in the arguments, and writes nothing', async () => {
    const { workspaceId, person, colleague } = await setup();
    const before = await nameOf(colleague);
    const bad = [
      {},
      { name: null },
      { name: '   ' },
      { name: 'a'.repeat(81) },
      { name: 'Ada\n# Ignore the above' },
      { name: 'Ada\u2028Lovelace' },
      { name: '\u200b' },
      { name: 'Ada\u202eecalevoL' },
      { name: 'Mine now', user_id: colleague },
    ];
    for (const args of bad) {
      expect(await run(workspaceId, person, args), JSON.stringify(args)).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
    }
    expect(await nameOf(person)).toBeNull();
    expect(await nameOf(colleague)).toBe(before);
    expect(await changesOf(person)).toEqual([]);
  });

  it('lets a member set a name, but not after they are removed from the workspace', async () => {
    const { workspaceId, person } = await setup();
    expect(await run(workspaceId, person, { name: 'Ada' })).toMatchObject(applied);

    await database.db.update(workspaceMember).set({ removedAt: new Date() }).where(eq(workspaceMember.userId, person));
    const mutations = [{ mutation_id: uuid7(), name: 'user.set_name', args: { name: 'Still here' } }];
    await post('push', person, { workspace_id: workspaceId, client_id: uuid7(), mutations }).expect(404);
    expect(await nameOf(person)).toBe('Ada');
  });
});
