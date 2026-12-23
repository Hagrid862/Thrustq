import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { and, desc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { change, workspace } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `workspace.rename` through the real push endpoint: owners only, the slug stays, the change reaches the log.

let counter = 0;
const uuid7 = () => `0193f300-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('workspace.rename', () => {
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

  const rename = async (userId: string, args: Record<string, unknown>, workspaceId = fixture.workspace.id) => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name: 'workspace.rename', args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId, client_id: uuid7(), mutations: [mutation] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0] satisfies MutationResultEntry;
  };

  const current = async () => {
    const [row] = await database.db.select().from(workspace).where(eq(workspace.id, fixture.workspace.id));
    if (!row) throw new Error('no workspace');
    return row;
  };

  const workspaceChanges = () =>
    database.db
      .select({ seq: change.seq, entityId: change.entityId, op: change.op })
      .from(change)
      .where(and(eq(change.workspaceId, fixture.workspace.id), eq(change.entity, 'workspace')))
      .orderBy(desc(change.seq));

  it('lets an owner rename the workspace; the slug stays and the change is logged', async () => {
    const before = await current();
    const changesBefore = await workspaceChanges();
    expect(await rename(fixture.viewers.owner.actor.userId, { name: '  Renamed  ' })).toMatchObject({
      status: 'applied',
      result: {},
    });
    const after = await current();
    expect(after.name).toBe('Renamed');
    expect(after.slug).toBe(before.slug);
    const changesAfter = await workspaceChanges();
    expect(changesAfter).toHaveLength(changesBefore.length + 1);
    expect(changesAfter[0]).toMatchObject({ entityId: fixture.workspace.id, op: 'upsert' });
  });

  it('is a no-op for the same name: applied, nothing written', async () => {
    const changesBefore = await workspaceChanges();
    expect(await rename(fixture.viewers.owner.actor.userId, { name: 'Renamed' })).toMatchObject({
      status: 'applied',
    });
    expect(await workspaceChanges()).toEqual(changesBefore);
  });

  it('is forbidden for a member who is not an owner', async () => {
    for (const viewer of [fixture.viewers.teamMember, fixture.viewers.projectMember, fixture.viewers.nonMember]) {
      expect(await rename(viewer.actor.userId, { name: 'Taken over' }), viewer.name).toMatchObject({
        status: 'rejected',
        code: 'forbidden',
      });
    }
    expect((await current()).name).toBe('Renamed');
  });

  it('answers 404 to a removed member and to someone of another workspace, as for a missing workspace', async () => {
    for (const viewer of [fixture.viewers.removedMember, fixture.viewers.outsider]) {
      const mutation: MutationEnvelope = { mutation_id: uuid7(), name: 'workspace.rename', args: { name: 'Taken' } };
      const response = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, viewer.actor.userId)
        .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations: [mutation] });
      expect(response.status, viewer.name).toBe(404);
      expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
    }
    expect((await current()).name).toBe('Renamed');
  });

  it('refuses a name that is not valid, or arguments it does not know (the slug among them)', async () => {
    const owner = fixture.viewers.owner.actor.userId;
    for (const args of [{ name: '' }, { name: 'x'.repeat(81) }, { name: 'Ok', slug: 'new-slug' }]) {
      expect(await rename(owner, args), JSON.stringify(args)).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
    }
    expect(await current()).toMatchObject({ name: 'Renamed', slug: fixture.workspace.slug });
  });

  describe('workspace.delete and workspace.restore (#700)', () => {
    const push = async (userId: string, name: string, args: Record<string, unknown>) => {
      const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
      const response = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, userId)
        .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations: [mutation] })
        .expect(200);
      const parsed = pushResponseSchema.parse(response.body);
      if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
      return parsed.results[0] satisfies MutationResultEntry;
    };
    const owner = () => fixture.viewers.owner.actor.userId;

    it('refuses a name that is not the workspace’s', async () => {
      const result = await push(owner(), 'workspace.delete', { name: 'renamed' });
      expect(result).toMatchObject({ status: 'rejected', code: 'validation_failed' });
      expect((await current()).deleteAfter).toBeNull();
    });

    it('schedules the deletion 14 days ahead, keeps that date when asked again, and takes it back', async () => {
      const changesBefore = (await workspaceChanges()).length;
      expect(await push(owner(), 'workspace.delete', { name: ' Renamed ' })).toMatchObject({ status: 'applied' });
      const scheduled = (await current()).deleteAfter;
      const days = ((scheduled?.getTime() ?? 0) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(13.99);
      expect(days).toBeLessThanOrEqual(14);
      expect(await workspaceChanges()).toHaveLength(changesBefore + 1);

      expect(await push(owner(), 'workspace.delete', { name: 'Renamed' })).toMatchObject({ status: 'applied' });
      expect((await current()).deleteAfter).toEqual(scheduled);
      expect(await workspaceChanges()).toHaveLength(changesBefore + 1);

      // The workspace works as before while it waits.
      expect(await rename(owner(), { name: 'Still here' })).toMatchObject({ status: 'applied' });

      expect(await push(owner(), 'workspace.restore', {})).toMatchObject({ status: 'applied' });
      expect((await current()).deleteAfter).toBeNull();
      const changesAfter = (await workspaceChanges()).length;
      expect(await push(owner(), 'workspace.restore', {})).toMatchObject({ status: 'applied' });
      expect(await workspaceChanges()).toHaveLength(changesAfter);
    });
  });
});
