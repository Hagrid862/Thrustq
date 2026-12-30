import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  DASHBOARD_MAX_CHARTS,
  type MutationResultEntry,
  pullResponseSchema,
  pushResponseSchema,
  type SyncChange,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { dashboard, team, teamMember } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createTeam, createTeamMember, createWorkspace, createWorkspaceMember } from '../../test/factories.js';

// Dashboards of Insights (#777) through the real endpoints: who may change one, and who receives it.

let counter = 0;
const uuid7 = () => `0193f777-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('dashboards', () => {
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

  /** An owner, two teams, a creator and a teammate in the first, and someone in neither. */
  async function world() {
    const db = database.db;
    const { id: workspaceId } = await createWorkspace(db);
    const owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId });
    const other = await createTeam(db, { workspaceId });
    const creator = (await createTeamMember(db, { teamId: team.id })).userId;
    const mate = (await createTeamMember(db, { teamId: team.id })).userId;
    const stranger = (await createWorkspaceMember(db, { workspaceId })).userId;
    return { workspaceId, owner, team, other, creator, mate, stranger };
  }
  type World = Awaited<ReturnType<typeof world>>;

  async function run(w: World, userId: string, name: string, args: Record<string, unknown>) {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({
        protocol_version: 1,
        workspace_id: w.workspaceId,
        client_id: uuid7(),
        mutations: [{ mutation_id: uuid7(), name, args }],
      })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    return parsed.results[0] as MutationResultEntry;
  }
  const applied = { status: 'applied' };
  const rejected = (code: string) => ({ status: 'rejected', code });

  async function pull(w: World, userId: string, cursor: string | null = null, teams: string[] = []) {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: w.workspaceId, cursor, held: { teams, projects: [] } })
      .expect(200);
    const parsed = pullResponseSchema.parse(response.body);
    if (parsed.type !== 'changes') throw new Error('expected changes');
    return {
      cursor: parsed.cursor,
      teams: parsed.bootstrap.teams,
      dashboards: parsed.changes.filter((c: SyncChange) => c.entity === 'dashboard'),
    };
  }
  const ids = async (w: World, userId: string) => (await pull(w, userId)).dashboards.map((change) => change.id);
  const row = async (id: string) => (await database.db.select().from(dashboard).where(eq(dashboard.id, id)))[0] ?? null;

  async function created(w: World, userId = w.creator, charts: string[] = ['']) {
    const id = uuid7();
    expect(await run(w, userId, 'dashboard.create', { id, name: 'Team health', charts })).toMatchObject(applied);
    return id;
  }

  it('is its creator’s alone until it is shared', async () => {
    const w = await world();
    const id = await created(w);
    expect(await ids(w, w.creator)).toEqual([id]);
    expect(await ids(w, w.mate)).toEqual([]);
    expect(await ids(w, w.owner)).toEqual([]);
    for (const [name, args] of [
      ['dashboard.rename', { name: 'Mine' }],
      ['dashboard.add_chart', { chart: 'measure=age' }],
      ['dashboard.remove_chart', { chart: '' }],
      ['dashboard.set_sharing', { team_id: w.team.id }],
      ['dashboard.delete', {}],
    ] as const) {
      expect(await run(w, w.owner, name, { dashboard_id: id, ...args })).toMatchObject(rejected('not_found'));
    }
  });

  it('adds and removes one chart at a time, holding at most twelve', async () => {
    const w = await world();
    const charts = Array.from({ length: DASHBOARD_MAX_CHARTS }, (_, n) => `measure=age&n=${n}`);
    const id = await created(w, w.creator, charts.slice(1));
    const add = (chart: string) => run(w, w.creator, 'dashboard.add_chart', { dashboard_id: id, chart });
    expect(await add(charts[0] as string)).toMatchObject(applied);
    // One it has is nothing new; a thirteenth is refused.
    expect(await add(charts[0] as string)).toMatchObject(applied);
    expect(await add('measure=burnup')).toMatchObject(rejected('validation_failed'));
    expect(await run(w, w.creator, 'dashboard.remove_chart', { dashboard_id: id, chart: charts[1] })).toMatchObject(
      applied,
    );
    expect((await row(id))?.charts).toEqual([...charts.slice(2), charts[0]]);
  });

  it.each([
    ['U+0000', 'measure=age\u0000'],
    ['a lone surrogate', 'measure=age\ud800'],
  ])('refuses a chart with %s, so the push is not tried again', async (_, chart) => {
    const w = await world();
    const id = await created(w);
    for (const [name, args] of [
      ['dashboard.create', { id: uuid7(), name: 'Bad', charts: [chart] }],
      ['dashboard.add_chart', { dashboard_id: id, chart }],
      ['dashboard.remove_chart', { dashboard_id: id, chart }],
    ] as const) {
      expect(await run(w, w.creator, name, args)).toMatchObject(rejected('validation_failed'));
    }
    expect((await row(id))?.charts).toEqual(['']);
  });

  it('is received by the team it is shared with, changed by its creator only', async () => {
    const w = await world();
    const id = await created(w);
    expect(await run(w, w.creator, 'dashboard.set_sharing', { dashboard_id: id, team_id: w.other.id })).toMatchObject(
      rejected('not_found'),
    );
    expect(await run(w, w.creator, 'dashboard.set_sharing', { dashboard_id: id, team_id: w.team.id })).toMatchObject(
      applied,
    );
    expect(await ids(w, w.mate)).toEqual([id]);
    expect(await ids(w, w.stranger)).toEqual([]);
    expect(await run(w, w.mate, 'dashboard.rename', { dashboard_id: id, name: 'Mine now' })).toMatchObject(
      rejected('forbidden'),
    );
    expect(await run(w, w.mate, 'dashboard.delete', { dashboard_id: id })).toMatchObject(rejected('forbidden'));
    expect(await run(w, w.owner, 'dashboard.delete', { dashboard_id: id })).toMatchObject(rejected('forbidden'));
    expect(await run(w, w.stranger, 'dashboard.delete', { dashboard_id: id })).toMatchObject(rejected('not_found'));
  });

  it('is taken back from a team it leaves', async () => {
    const w = await world();
    const id = await created(w);
    await run(w, w.creator, 'dashboard.set_sharing', { dashboard_id: id, team_id: w.team.id });
    const before = await pull(w, w.mate);
    expect(before.dashboards.map((change) => change.id)).toEqual([id]);

    await run(w, w.creator, 'dashboard.set_sharing', { dashboard_id: id, team_id: null });
    const after = await pull(w, w.mate, before.cursor, before.teams);
    expect(after.dashboards).toEqual([expect.objectContaining({ id, op: 'delete' })]);
    expect(await ids(w, w.creator)).toEqual([id]);
  });

  it('is a guest’s to make and share with their own team, as a saved view is', async () => {
    const w = await world();
    const guest = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'guest' })).userId;
    await createTeamMember(database.db, { teamId: w.team.id, userId: guest });
    const id = await created(w, guest);
    const share = (teamId: string) => run(w, guest, 'dashboard.set_sharing', { dashboard_id: id, team_id: teamId });
    // A public team they were not added to is not theirs to see.
    await database.db.update(team).set({ access: 'public' }).where(eq(team.id, w.other.id));
    expect(await share(w.other.id)).toMatchObject(rejected('not_found'));
    expect(await share(w.team.id)).toMatchObject(applied);
    expect(await ids(w, w.mate)).toEqual([id]);
  });

  it('reaches members through a public team, and never a guest outside it', async () => {
    const w = await world();
    const guest = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'guest' })).userId;
    await database.db.update(team).set({ access: 'public' }).where(eq(team.id, w.team.id));
    const id = await created(w);
    await run(w, w.creator, 'dashboard.set_sharing', { dashboard_id: id, team_id: w.team.id });
    expect(await ids(w, w.stranger)).toEqual([id]);
    expect(await ids(w, guest)).toEqual([]);
    expect(await run(w, guest, 'dashboard.delete', { dashboard_id: id })).toMatchObject(rejected('not_found'));
  });

  it.each(['owner', 'admin'] as const)('can be deleted by an %s once its creator lost its team', async (role) => {
    const w = await world();
    const boss = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role })).userId;
    await createTeamMember(database.db, { teamId: w.team.id, userId: boss });
    const id = await created(w);
    await run(w, w.creator, 'dashboard.set_sharing', { dashboard_id: id, team_id: w.team.id });
    await database.db.delete(teamMember).where(eq(teamMember.userId, w.creator));
    expect(await run(w, w.creator, 'dashboard.rename', { dashboard_id: id, name: 'x' })).toMatchObject(
      rejected('not_found'),
    );
    expect(await run(w, w.mate, 'dashboard.delete', { dashboard_id: id })).toMatchObject(rejected('forbidden'));
    expect(await run(w, boss, 'dashboard.delete', { dashboard_id: id })).toMatchObject(applied);
    expect(await row(id)).toBeNull();
  });
});
