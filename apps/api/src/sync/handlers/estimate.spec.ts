import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type EstimateScale,
  type MutationEnvelope,
  type MutationResultEntry,
  pushResponseSchema,
} from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, issue, team } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `issue.set_estimate`, `team.set_estimate_scale` and `issue.create` with an estimate (#702) through the real endpoint:
// who may, which values each scale takes, what is written and what is not.

let counter = 0;
const uuid7 = () => `0193fa00-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('estimates', () => {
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

  const owner = () => fixture.viewers.owner.actor.userId;
  const teamMember = () => fixture.viewers.teamMember.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations: [mutation] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  const setScale = (userId: string, scale: string) =>
    run(userId, 'team.set_estimate_scale', { team_id: fixture.team.id, scale });
  const setEstimate = (userId: string, issueId: string, estimate: number | null) =>
    run(userId, 'issue.set_estimate', { issue_id: issueId, estimate });

  const giveScale = (scale: EstimateScale) =>
    database.db.update(team).set({ estimateScale: scale }).where(eq(team.id, fixture.team.id));
  const publicIssue = (overrides: Parameters<typeof createIssue>[1] = {}) =>
    createIssue(database.db, { projectId: fixture.public.project.id, ...overrides });
  const estimateOf = async (id: string) =>
    (await database.db.select({ estimate: issue.estimate }).from(issue).where(eq(issue.id, id)))[0]?.estimate;
  const eventsOf = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'estimate_changed')))
      .orderBy(asc(activityEvent.createdAt));
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));

  describe('team.set_estimate_scale', () => {
    it('lets an owner pick a scale and turn estimates off again, with one change for the team', async () => {
      await giveScale('none');
      const before = (await changesOf(fixture.team.id)).length;

      expect(await setScale(owner(), 'fibonacci')).toMatchObject({ status: 'applied', result: {} });
      expect(await setScale(owner(), 'fibonacci')).toMatchObject({ status: 'applied' });
      expect(await changesOf(fixture.team.id)).toHaveLength(before + 1);
      expect(await setScale(owner(), 'none')).toMatchObject({ status: 'applied' });
      expect(await changesOf(fixture.team.id)).toHaveLength(before + 2);
    });

    it('refuses a member of the team, hides the team from others, and takes no scale it does not know', async () => {
      await giveScale('none');
      expect(await setScale(teamMember(), 'linear')).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await setScale(nonMember(), 'linear')).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await setScale(owner(), 'points')).toMatchObject({ status: 'rejected', code: 'validation_failed' });
    });

    it('keeps the estimates that are set when the scale changes', async () => {
      await giveScale('exponential');
      const row = await publicIssue({ estimate: 16 });
      expect(await setScale(owner(), 'linear')).toMatchObject({ status: 'applied' });
      expect(await estimateOf(row.id)).toBe(16);
    });
  });

  describe('issue.set_estimate', () => {
    it('sets, changes and clears the estimate, each with its own entry and a change for the issue', async () => {
      await giveScale('fibonacci');
      const row = await publicIssue();

      expect(await setEstimate(teamMember(), row.id, 5)).toMatchObject({ status: 'applied', result: {} });
      expect(await setEstimate(teamMember(), row.id, 8)).toMatchObject({ status: 'applied' });
      expect(await setEstimate(owner(), row.id, null)).toMatchObject({ status: 'applied' });
      expect(await estimateOf(row.id)).toBeNull();
      expect((await eventsOf(row.id)).map((event) => event.data)).toEqual([
        { from: null, to: 5 },
        { from: 5, to: 8 },
        { from: 8, to: null },
      ]);
      expect((await changesOf(row.id)).map((entry) => entry.op)).toEqual(['upsert', 'upsert', 'upsert']);
    });

    it('is a no-op for the value the issue has, even one its scale no longer offers', async () => {
      await giveScale('linear');
      const row = await publicIssue({ estimate: 8 });
      expect(await setEstimate(teamMember(), row.id, 8)).toMatchObject({ status: 'applied' });
      expect(await eventsOf(row.id)).toHaveLength(0);
      expect(await changesOf(row.id)).toHaveLength(0);
    });

    it('refuses a value off the scale, and any value while estimates are off, but still clears', async () => {
      await giveScale('exponential');
      const row = await publicIssue({ estimate: 4 });
      expect(await setEstimate(teamMember(), row.id, 3)).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
      await giveScale('none');
      expect(await setEstimate(teamMember(), row.id, 2)).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
      expect(await estimateOf(row.id)).toBe(4);
      expect(await setEstimate(teamMember(), row.id, null)).toMatchObject({ status: 'applied' });
      expect(await estimateOf(row.id)).toBeNull();
    });

    it('answers not_found for an issue of a project the person cannot see', async () => {
      await giveScale('fibonacci');
      const hidden = await createIssue(database.db, { projectId: fixture.private.project.id });
      expect(await setEstimate(teamMember(), hidden.id, 3)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await estimateOf(hidden.id)).toBeNull();
    });

    it('sizes an archived issue like any other, and answers not_found for one in the trash', async () => {
      await giveScale('fibonacci');
      const archived = await publicIssue({ archivedAt: new Date() });
      expect(await setEstimate(teamMember(), archived.id, 3)).toMatchObject({ status: 'applied' });
      expect(await estimateOf(archived.id)).toBe(3);

      const trashed = await publicIssue({ estimate: 5, deletedAt: new Date() });
      expect(await setEstimate(teamMember(), trashed.id, 8)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await estimateOf(trashed.id)).toBe(5);
    });
  });

  describe('issue.create with an estimate', () => {
    const create = (estimate: number) => {
      const id = uuid7();
      return {
        id,
        result: run(teamMember(), 'issue.create', {
          id,
          project_id: fixture.public.project.id,
          title: 'Sized from the start',
          estimate,
        }),
      };
    };

    it('writes it with the issue, without an estimate_changed entry', async () => {
      await giveScale('tshirt');
      const { id, result } = create(5);
      expect(await result).toMatchObject({ status: 'applied' });
      expect(await estimateOf(id)).toBe(5);
      expect(await eventsOf(id)).toHaveLength(0);
    });

    it('keeps the issue and drops only an estimate the scale stopped having', async () => {
      await giveScale('tshirt');
      const off = create(4);
      expect(await off.result).toMatchObject({ status: 'applied', result: { estimate_dropped: true } });
      expect(await estimateOf(off.id)).toBeNull();

      await giveScale('none');
      const unused = create(5);
      expect(await unused.result).toMatchObject({ status: 'applied', result: { estimate_dropped: true } });
      expect(await estimateOf(unused.id)).toBeNull();
    });
  });
});
