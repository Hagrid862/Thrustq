import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FAVORITE_LIMIT, type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, cycle, favorite, team } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createCycle,
  createFavorite,
  createIssue,
  createProject,
  createSavedView,
  createTeam,
  createTeamMember,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `favorite.add`, `.remove` and `.move` (#699; sync-protocol.md decision 67) through the real endpoint: the person's own
// rows in their user scope. Who receives a row is in the leak suite and `change-scope.spec.ts`.

let counter = 0;
const uuid7 = () => `0193f900-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('favorites', () => {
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

  /** A person of the workspace in a team of their own, with a public and a private project they are not in. */
  async function newPerson() {
    const workspaceId = fixture.workspace.id;
    const userId = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    const team = await createTeam(database.db, { workspaceId });
    await createTeamMember(database.db, { teamId: team.id, userId });
    const open = await createProject(database.db, { teamId: team.id, workspaceId });
    const secret = await createProject(database.db, { teamId: team.id, workspaceId, access: 'private' });
    const issue = await createIssue(database.db, { projectId: open.id });
    const hidden = await createIssue(database.db, { projectId: secret.id });
    const cycle = await createCycle(database.db, { teamId: team.id, workspaceId });
    return { userId, team, open, secret, issue, hidden, cycle };
  }

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutations = [{ mutation_id: uuid7(), name, args }] as MutationEnvelope[];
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
  const applied = { status: 'applied', result: {} };
  const rows = (userId: string) =>
    database.db.select().from(favorite).where(eq(favorite.userId, userId)).orderBy(asc(favorite.position));
  const targets = async (userId: string) => (await rows(userId)).map((row) => row.targetId);
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));

  it('adds what the person sees to the end of their list, once, in their user scope, with no Activity', async () => {
    const me = await newPerson();
    const activityBefore = await database.db.select().from(activityEvent);
    for (const [kind, target_id] of [
      ['issue', me.issue.id],
      ['project', me.open.id],
      ['cycle', me.cycle.id],
    ] as const) {
      expect(await run(me.userId, 'favorite.add', { kind, target_id })).toMatchObject(applied);
    }
    expect(await run(me.userId, 'favorite.add', { kind: 'issue', target_id: me.issue.id })).toMatchObject(applied);

    const mine = await rows(me.userId);
    expect(mine.map(({ kind, position }) => [kind, position])).toEqual([
      ['issue', 1],
      ['project', 2],
      ['cycle', 3],
    ]);
    const written = await changesOf(mine[0]?.id ?? '');
    expect(written).toMatchObject([
      { entity: 'favorite', op: 'upsert', userId: me.userId, projectId: null, teamId: null, refProjectId: null },
    ]);
    expect(await database.db.select().from(activityEvent)).toHaveLength(activityBefore.length);
  });

  it('refuses what the person cannot see as not_found, and writes nothing', async () => {
    const me = await newPerson();
    const other = await newPerson();
    for (const [kind, target_id] of [
      ['issue', me.hidden.id],
      ['project', me.secret.id],
      ['project', other.open.id],
      ['issue', other.issue.id],
      ['cycle', other.cycle.id],
      ['view', uuid7()],
      ['issue', uuid7()],
    ] as const) {
      expect(await run(me.userId, 'favorite.add', { kind, target_id }), `${kind} ${target_id}`).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
    }
    expect(await rows(me.userId)).toEqual([]);
  });

  it('removes the person’s own, also one whose target they lost, and nothing for one that is not there', async () => {
    const me = await newPerson();
    const kept = await createFavorite(database.db, {
      userId: me.userId,
      workspaceId: fixture.workspace.id,
      targetId: me.hidden.id,
    });
    const args = { kind: 'issue', target_id: me.hidden.id };
    expect(await run(me.userId, 'favorite.remove', args)).toMatchObject(applied);
    expect(await run(me.userId, 'favorite.remove', args)).toMatchObject(applied);
    expect(await rows(me.userId)).toEqual([]);
    expect(await changesOf(kept.id)).toMatchObject([{ op: 'delete', userId: me.userId }]);
  });

  it('never touches another person’s favorite of the same target', async () => {
    const me = await newPerson();
    const other = fixture.viewers.owner.actor.userId;
    const theirs = await createFavorite(database.db, {
      userId: other,
      workspaceId: fixture.workspace.id,
      targetId: me.issue.id,
    });
    await run(me.userId, 'favorite.remove', { kind: 'issue', target_id: me.issue.id });
    // Not on their list: nothing to move, and nobody else's row is touched.
    expect(
      await run(me.userId, 'favorite.move', { kind: 'issue', target_id: me.issue.id, before_target_id: null }),
    ).toMatchObject(applied);
    expect(await database.db.select().from(favorite).where(eq(favorite.id, theirs.id))).toEqual([theirs]);
    expect(await changesOf(theirs.id)).toEqual([]);
  });

  it('moves one before another or last, and writes only the rows whose place changes', async () => {
    const me = await newPerson();
    const ids = [me.issue.id, me.open.id, me.cycle.id];
    for (const [index, target_id] of ids.entries()) {
      await run(me.userId, 'favorite.add', { kind: (['issue', 'project', 'cycle'] as const)[index], target_id });
    }
    const [first, second, third] = await rows(me.userId);
    const move = (target_id: string, before_target_id: string | null, kind = 'cycle') =>
      run(me.userId, 'favorite.move', { kind, target_id, before_target_id });

    expect(await move(me.cycle.id, me.open.id)).toMatchObject(applied);
    expect(await targets(me.userId)).toEqual([me.issue.id, me.cycle.id, me.open.id]);
    expect(await changesOf(first?.id ?? '')).toHaveLength(1);
    expect(await changesOf(second?.id ?? '')).toHaveLength(2);
    expect(await changesOf(third?.id ?? '')).toHaveLength(2);

    expect(await move(me.issue.id, null, 'issue')).toMatchObject(applied);
    expect(await targets(me.userId)).toEqual([me.cycle.id, me.open.id, me.issue.id]);
    expect((await rows(me.userId)).map((row) => row.position)).toEqual([1, 2, 3]);
    // Where it is already: a no-op.
    expect(await move(me.issue.id, null, 'issue')).toMatchObject(applied);
    expect(await changesOf(first?.id ?? '')).toHaveLength(2);
  });

  it('goes with a deleted view, for everyone who kept it', async () => {
    const me = await newPerson();
    const colleague = (await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id })).userId;
    await createTeamMember(database.db, { teamId: me.team.id, userId: colleague });
    const view = await createSavedView(database.db, {
      userId: me.userId,
      workspaceId: fixture.workspace.id,
      scope: 'team',
      teamId: me.team.id,
      sharedWithTeamId: me.team.id,
    });
    await run(me.userId, 'favorite.add', { kind: 'view', target_id: view.id });
    await run(colleague, 'favorite.add', { kind: 'view', target_id: view.id });
    const [kept] = await rows(colleague);

    expect(await run(me.userId, 'saved_view.delete', { saved_view_id: view.id })).toMatchObject(applied);
    expect(await rows(me.userId)).toEqual([]);
    expect(await rows(colleague)).toEqual([]);
    expect((await changesOf(kept?.id ?? '')).map((row) => [row.op, row.userId])).toEqual([
      ['upsert', colleague],
      ['delete', colleague],
    ]);
  });

  it('waits for a cycle that is being removed, and keeps no favorite of it', async () => {
    const me = await newPerson();
    let adding: Promise<MutationResultEntry> | undefined;
    await database.db.transaction(async (tx) => {
      await tx.delete(cycle).where(eq(cycle.id, me.cycle.id));
      adding = run(me.userId, 'favorite.add', { kind: 'cycle', target_id: me.cycle.id });
      await vi.waitFor(async () => {
        const { rows: waiting } = await database.db.execute(
          sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        );
        expect(waiting).toHaveLength(1);
      });
    });
    expect(await adding).toMatchObject({ status: 'rejected', code: 'not_found' });
    expect(await rows(me.userId)).toHaveLength(0);
  }, 20_000);

  it('lets cycles be turned off while a cycle they remove is being kept', async () => {
    const me = await newPerson();
    const owner = fixture.viewers.owner.actor.userId;
    await database.db.update(team).set({ cyclesEnabled: true, cycleSettingsBy: owner }).where(eq(team.id, me.team.id));
    const upcoming = await createCycle(database.db, {
      teamId: me.team.id,
      workspaceId: fixture.workspace.id,
      startsOn: '2999-01-07',
      endsOn: '2999-01-13',
    });
    const waiting = (count: number) =>
      vi.waitFor(async () => {
        const { rows: found } = await database.db.execute(
          sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        );
        expect(found).toHaveLength(count);
      });
    let adding: Promise<MutationResultEntry> | undefined;
    let turningOff: Promise<MutationResultEntry> | undefined;
    await database.db.transaction(async (tx) => {
      // Holds the add at the person's list, after it has locked the cycle.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`favorite:${me.userId}:${fixture.workspace.id}`}, 0))`,
      );
      adding = run(me.userId, 'favorite.add', { kind: 'cycle', target_id: upcoming.id });
      await waiting(1);
      turningOff = run(owner, 'team.set_cycle_settings', { team_id: me.team.id, cycles_enabled: false });
      await waiting(2);
    });
    expect(await adding).toMatchObject(applied);
    expect(await turningOff).toMatchObject(applied);
    expect(await rows(me.userId)).toHaveLength(0);
  }, 20_000);

  it(`takes at most ${FAVORITE_LIMIT}`, async () => {
    const me = await newPerson();
    await database.db.insert(favorite).values(
      Array.from({ length: FAVORITE_LIMIT }, (_, index) => ({
        userId: me.userId,
        workspaceId: fixture.workspace.id,
        kind: 'issue' as const,
        targetId: uuid7(),
        position: index + 1,
      })),
    );
    expect(await run(me.userId, 'favorite.add', { kind: 'issue', target_id: me.issue.id })).toMatchObject({
      status: 'rejected',
      code: 'validation_failed',
    });
    expect(await rows(me.userId)).toHaveLength(FAVORITE_LIMIT);
  });
});
