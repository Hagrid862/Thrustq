import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  type MutationEnvelope,
  type MutationResultEntry,
  type PullResponse,
  projectAccessImpactSchema,
  pullResponseSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import type { Transaction } from '../../database/database.js';
import {
  activityEvent,
  assignmentMarker,
  change,
  comment,
  issue,
  project,
  projectMember,
  visibleProject,
  workspaceCounter,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createComment,
  createIssue,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `project.set_access` and its dry run (#176) through the real endpoints: the three setups of success criterion 3,
// D9 with its Activity, the Triage project (D21), the numbers of the dry run against what the mutation then does, the
// purge and bootstrap on the next pull, every rejection and the race with a move into the project.

let counter = 0;
const uuid7 = () => `0193f600-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

type Changes = Extract<PullResponse, { type: 'changes' }>;
interface Held {
  readonly cursor: string | null;
  readonly held: { teams: string[]; projects: string[] };
}

describe.runIf(hasTestDatabase)('project.set_access', () => {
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

  const workspaceId = () => fixture.workspace.id;
  const owner = () => fixture.viewers.owner.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const removedMember = () => fixture.viewers.removedMember.actor.userId;
  const outsider = () => fixture.viewers.outsider.actor.userId;

  const push = (userId: string, name: string, args: Record<string, unknown>) => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    return request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations: [mutation] });
  };

  /** Pushes one mutation, from a client of its own, and returns its result. */
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const response = await push(userId, name, args).expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };

  const makePrivate = (userId: string, projectId: string, memberIds: readonly string[]) =>
    run(userId, 'project.set_access', { project_id: projectId, access: 'private', member_ids: memberIds });
  const makePublic = (userId: string, projectId: string) =>
    run(userId, 'project.set_access', { project_id: projectId, access: 'public' });

  const impact = (userId: string, projectId: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post(`/api/projects/${projectId}/access-impact`)
      .set(TEST_USER_HEADER, userId)
      .send(body);
  const impactPrivate = (userId: string, projectId: string, memberIds: readonly string[]) =>
    impact(userId, projectId, { access: 'private', member_ids: memberIds });

  /** As in `project-member.spec.ts`: holds the rows `lock` takes while the pushes start one by one, each waiting. */
  const whileLocked = async (
    lock: (tx: Transaction) => PromiseLike<unknown>,
    ...pushes: (() => Promise<MutationResultEntry>)[]
  ) => {
    const running: Promise<MutationResultEntry>[] = [];
    await database.db.transaction(async (tx) => {
      await lock(tx);
      for (const next of pushes) {
        running.push(next());
        await expect
          .poll(async () => {
            const { rows } = await database.db.execute(
              sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
            );
            return rows.length;
          })
          .toBe(running.length);
      }
    });
    return Promise.all(running);
  };
  const holdCounter = (tx: Transaction) =>
    tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())).for('update');

  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const projectRow = async (id: string) => (await database.db.select().from(project).where(eq(project.id, id)))[0];
  const memberIdsOf = async (projectId: string) =>
    (await database.db.select().from(projectMember).where(eq(projectMember.projectId, projectId))).map(
      (row) => row.userId,
    );
  const viewersOf = async (projectId: string) =>
    (
      await database.db
        .select({ userId: visibleProject.userId })
        .from(visibleProject)
        .where(eq(visibleProject.projectId, projectId))
        .orderBy(asc(visibleProject.userId))
    ).map((row) => row.userId);
  const lostAccessEvents = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'assignee_changed')));
  const markersOf = (issueId: string) =>
    database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issueId));
  const changesOf = async (entityId: string) =>
    (await database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq))).map(
      ({ entity, op, projectId }) => ({ entity, op, projectId }),
    );
  const changeCount = async () => (await database.db.select({ seq: change.seq }).from(change)).length;
  const sorted = (ids: readonly string[]) => [...ids].sort();

  /**
   * A team of four (Ana, Ben, Cal, Dan) with a public project (not its Triage project) that has an issue assigned to
   * each of them, one assigned to the owner, one unassigned and a comment on Ana's. The owner is in no team and sees
   * everything. In another project of the team, Ana has an issue that must stay hers.
   */
  async function setup() {
    const web = await createTeam(database.db, { workspaceId: workspaceId() });
    const people = {
      ana: (await createTeamMember(database.db, { teamId: web.id })).userId,
      ben: (await createTeamMember(database.db, { teamId: web.id })).userId,
      cal: (await createTeamMember(database.db, { teamId: web.id })).userId,
      dan: (await createTeamMember(database.db, { teamId: web.id })).userId,
    };
    const target = await createProject(database.db, { teamId: web.id });
    const issues = {
      ana: await createIssue(database.db, { projectId: target.id, creatorId: owner(), assigneeId: people.ana }),
      ben: await createIssue(database.db, { projectId: target.id, creatorId: owner(), assigneeId: people.ben }),
      cal: await createIssue(database.db, { projectId: target.id, creatorId: owner(), assigneeId: people.cal }),
      dan: await createIssue(database.db, { projectId: target.id, creatorId: owner(), assigneeId: people.dan }),
      owner: await createIssue(database.db, { projectId: target.id, creatorId: owner(), assigneeId: owner() }),
      nobody: await createIssue(database.db, { projectId: target.id, creatorId: owner() }),
    };
    const said = await createComment(database.db, { issueId: issues.ana.id, authorId: people.ana, body: 'Mine' });
    const elsewhere = await createIssue(database.db, {
      projectId: web.defaultProjectId,
      creatorId: owner(),
      assigneeId: people.ana,
    });
    return { web, people, target, issues, said, elsewhere };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;

  /** The dry run, then the mutation, and what each did: the dry run must have said it. */
  async function dryRunThenRun(s: Setup, memberIds: readonly string[]) {
    const before = await viewersOf(s.target.id);
    const issuesBefore = await Promise.all(Object.values(s.issues).map((row) => issueRow(row.id)));
    const changesBefore = await changeCount();
    const dryRun = await impactPrivate(owner(), s.target.id, memberIds).expect(200);
    const said = projectAccessImpactSchema.parse(dryRun.body);
    expect(dryRun.headers['cache-control']).toBe('no-store');
    // The dry run changed nothing.
    expect(await changeCount()).toBe(changesBefore);
    expect(await Promise.all(Object.values(s.issues).map((row) => issueRow(row.id)))).toEqual(issuesBefore);
    expect(await viewersOf(s.target.id)).toEqual(before);
    expect((await projectRow(s.target.id))?.access).toBe('public');

    expect(await makePrivate(owner(), s.target.id, memberIds)).toMatchObject({ status: 'applied', result: {} });
    const after = await viewersOf(s.target.id);
    let unassigned = 0;
    for (const row of Object.values(s.issues)) unassigned += (await lostAccessEvents(row.id)).length;
    // What the mutation did is what the dry run said, to the person and the issue.
    expect(said).toEqual({
      lostAccessUserIds: before.filter((userId) => !after.includes(userId)),
      unassignedIssues: unassigned,
    });
    return { said, after };
  }

  describe('the three setups of success criterion 3', () => {
    it('a private project with only the owner: everyone else loses it, their issues are unassigned (D9)', async () => {
      const s = await setup();
      const { said, after } = await dryRunThenRun(s, []);

      expect(after).toEqual([owner()]);
      expect(said.unassignedIssues).toBe(4);
      expect(sorted(said.lostAccessUserIds)).toEqual(sorted(Object.values(s.people)));
      expect(await projectRow(s.target.id)).toMatchObject({ access: 'private' });
      expect(await memberIdsOf(s.target.id)).toEqual([]);
      for (const key of ['ana', 'ben', 'cal', 'dan'] as const) {
        expect((await issueRow(s.issues[key].id))?.assigneeId).toBeNull();
      }
      // The owner's own assignment and the unassigned issue are untouched.
      expect((await issueRow(s.issues.owner.id))?.assigneeId).toBe(owner());
      expect(await lostAccessEvents(s.issues.owner.id)).toEqual([]);
      expect(await lostAccessEvents(s.issues.nobody.id)).toEqual([]);
    });

    it('a private project with half the team: the ones who stay keep their issues, the others lose them', async () => {
      const s = await setup();
      const { said, after } = await dryRunThenRun(s, [s.people.ana, s.people.ben]);

      expect(sorted(after)).toEqual(sorted([owner(), s.people.ana, s.people.ben]));
      expect(said).toEqual({ lostAccessUserIds: sorted([s.people.cal, s.people.dan]), unassignedIssues: 2 });
      expect(sorted(await memberIdsOf(s.target.id))).toEqual(sorted([s.people.ana, s.people.ben]));
      expect((await issueRow(s.issues.ana.id))?.assigneeId).toBe(s.people.ana);
      expect((await issueRow(s.issues.ben.id))?.assigneeId).toBe(s.people.ben);
      expect((await issueRow(s.issues.cal.id))?.assigneeId).toBeNull();
      expect((await issueRow(s.issues.dan.id))?.assigneeId).toBeNull();
      expect(await lostAccessEvents(s.issues.ana.id)).toEqual([]);
      expect(await markersOf(s.issues.ana.id)).toHaveLength(1);
    });

    it('a public project for the whole team: the member list goes away, nobody loses anything', async () => {
      const s = await setup();
      await makePrivate(owner(), s.target.id, [s.people.ana, s.people.ben]);
      const rows = await database.db.select().from(projectMember).where(eq(projectMember.projectId, s.target.id));
      expect(rows).toHaveLength(2);
      // Cal and Dan lost their issues going private; give them back to see that going public takes none away.
      await database.db.update(issue).set({ assigneeId: s.people.cal }).where(eq(issue.id, s.issues.cal.id));
      const eventsBefore = (await lostAccessEvents(s.issues.cal.id)).length;
      const changesBefore = await changeCount();

      const dryRun = await impact(owner(), s.target.id, { access: 'public' }).expect(200);
      expect(projectAccessImpactSchema.parse(dryRun.body)).toEqual({ lostAccessUserIds: [], unassignedIssues: 0 });
      expect(await changeCount()).toBe(changesBefore);
      expect(await memberIdsOf(s.target.id)).toHaveLength(2);

      expect(await makePublic(owner(), s.target.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await projectRow(s.target.id)).toMatchObject({ access: 'public' });
      expect(await memberIdsOf(s.target.id)).toEqual([]);
      expect(sorted(await viewersOf(s.target.id))).toEqual(sorted([owner(), ...Object.values(s.people)]));
      expect((await issueRow(s.issues.cal.id))?.assigneeId).toBe(s.people.cal);
      expect(await lostAccessEvents(s.issues.cal.id)).toHaveLength(eventsBefore);
      // Each deleted member row and the project itself are changes under the project.
      for (const row of rows) {
        expect((await changesOf(row.id)).at(-1)).toEqual({
          entity: 'project_member',
          op: 'delete',
          projectId: s.target.id,
        });
      }
      expect((await changesOf(s.target.id)).at(-1)).toEqual({
        entity: 'project',
        op: 'upsert',
        projectId: s.target.id,
      });
    });
  });

  describe('making a project private', () => {
    it('unassigns each lost issue with an Activity entry by the actor, its marker gone, and keeps the rest (D9)', async () => {
      const s = await setup();
      await makePrivate(owner(), s.target.id, [s.people.ben]);

      for (const key of ['ana', 'cal', 'dan'] as const) {
        const { id } = s.issues[key];
        expect((await issueRow(id))?.assigneeId).toBeNull();
        const events = await lostAccessEvents(id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
          actorId: owner(),
          data: { from: s.people[key], to: null, reason: 'lost_access' },
        });
        expect(await markersOf(id)).toEqual([]);
        expect(await changesOf(id)).toEqual(
          expect.arrayContaining([{ entity: 'issue', op: 'upsert', projectId: s.target.id }]),
        );
        expect((await changesOf(events[0]?.id ?? '')).map((row) => row.op)).toEqual(['upsert']);
      }
      // Ben stays; Ana's other issue, in a project she still sees, stays hers; her comment stays.
      expect((await issueRow(s.issues.ben.id))?.assigneeId).toBe(s.people.ben);
      expect((await issueRow(s.elsewhere.id))?.assigneeId).toBe(s.people.ana);
      expect(await lostAccessEvents(s.elsewhere.id)).toEqual([]);
      expect(await database.db.select().from(comment).where(eq(comment.id, s.said.id))).toHaveLength(1);
      // The project and the new member are changes under it.
      const [member] = await database.db.select().from(projectMember).where(eq(projectMember.projectId, s.target.id));
      expect(await changesOf(member?.id ?? '')).toEqual([
        { entity: 'project_member', op: 'upsert', projectId: s.target.id },
      ]);
      expect((await changesOf(s.target.id)).at(-1)).toEqual({
        entity: 'project',
        op: 'upsert',
        projectId: s.target.id,
      });
    });

    it('lets owners keep seeing it without being listed (D20), and a listed person with it', async () => {
      const s = await setup();
      await makePrivate(owner(), s.target.id, []);
      expect(await viewersOf(s.target.id)).toEqual([owner()]);
      const again = await setup();
      expect(await makePrivate(owner(), again.target.id, [again.people.ana])).toMatchObject({ status: 'applied' });
      expect(sorted(await viewersOf(again.target.id))).toEqual(sorted([owner(), again.people.ana]));
    });

    it('is a no-op when the project already has that access, and a private one’s list changes with the member mutations', async () => {
      const s = await setup();
      await makePrivate(owner(), s.target.id, [s.people.ana]);
      const changesBefore = await changeCount();
      const members = await memberIdsOf(s.target.id);

      expect(await makePrivate(owner(), s.target.id, [s.people.ben, s.people.cal])).toMatchObject({
        status: 'applied',
        result: {},
      });
      expect(await memberIdsOf(s.target.id)).toEqual(members);
      expect((await impactPrivate(owner(), s.target.id, [s.people.ben]).expect(200)).body).toEqual({
        lostAccessUserIds: [],
        unassignedIssues: 0,
      });

      await makePublic(owner(), s.target.id);
      const afterPublic = await changeCount();
      expect(afterPublic).toBeGreaterThan(changesBefore);
      expect(await makePublic(owner(), s.target.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await changeCount()).toBe(afterPublic);
    });
  });

  describe('the Triage project (D21)', () => {
    it('can’t be made private, or public, whoever is asked, and nothing is written', async () => {
      const s = await setup();
      const before = await changeCount();
      for (const args of [
        { access: 'private', member_ids: [] },
        { access: 'private', member_ids: [s.people.ana] },
        { access: 'public' },
      ]) {
        expect(await run(owner(), 'project.set_access', { project_id: s.web.defaultProjectId, ...args })).toMatchObject(
          {
            status: 'rejected',
            code: 'triage_project',
          },
        );
        const dryRun = await impact(owner(), s.web.defaultProjectId, args).expect(409);
        expect(apiErrorSchema.parse(dryRun.body)).toMatchObject({ code: 'conflict' });
      }
      expect(await projectRow(s.web.defaultProjectId)).toMatchObject({ access: 'public' });
      expect(await changeCount()).toBe(before);
      // The fixture's team has one too.
      expect(await makePrivate(owner(), fixture.team.defaultProjectId, [])).toMatchObject({
        status: 'rejected',
        code: 'triage_project',
      });
    });

    it('is checked after who may ask: a member who sees it is forbidden, one who doesn’t gets not_found', async () => {
      const s = await setup();
      expect(await makePrivate(s.people.ana, s.web.defaultProjectId, [])).toMatchObject({
        status: 'rejected',
        code: 'forbidden',
      });
      expect(await makePrivate(nonMember(), s.web.defaultProjectId, [])).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
    });
  });

  describe('rejections', () => {
    it('are forbidden for a member who sees the project, not_found for one who doesn’t, 404 outside', async () => {
      const s = await setup();
      const closed = await createProject(database.db, { teamId: s.web.id, access: 'private' });
      await createProjectMember(database.db, { projectId: closed.id, userId: s.people.ben });
      const foreign = await createProject(database.db, { access: 'private' });
      const before = await changeCount();

      expect(await makePrivate(s.people.ana, s.target.id, [])).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await makePublic(s.people.ben, closed.id)).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await makePublic(s.people.ana, closed.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await makePrivate(nonMember(), s.target.id, [])).toMatchObject({ status: 'rejected', code: 'not_found' });
      for (const projectId of [uuid7(), foreign.id]) {
        expect(await makePrivate(owner(), projectId, [])).toMatchObject({ status: 'rejected', code: 'not_found' });
      }
      for (const userId of [removedMember(), outsider()]) {
        await push(userId, 'project.set_access', { project_id: s.target.id, access: 'private', member_ids: [] }).expect(
          404,
        );
      }
      expect(await projectRow(s.target.id)).toMatchObject({ access: 'public' });
      expect(await projectRow(closed.id)).toMatchObject({ access: 'private' });
      expect(await changeCount()).toBe(before);
    });

    it('are membership_invalid for someone on the list who is not in the team, and write nothing', async () => {
      const s = await setup();
      const elsewhere = await createTeam(database.db, { workspaceId: workspaceId() });
      const before = await changeCount();
      for (const userId of [
        nonMember(),
        owner(),
        removedMember(),
        outsider(),
        uuid7(),
        (await createTeamMember(database.db, { teamId: elsewhere.id })).userId,
      ]) {
        expect(await makePrivate(owner(), s.target.id, [s.people.ana, userId]), userId).toMatchObject({
          status: 'rejected',
          code: 'membership_invalid',
        });
        await impactPrivate(owner(), s.target.id, [s.people.ana, userId]).expect(400);
      }
      expect(await projectRow(s.target.id)).toMatchObject({ access: 'public' });
      expect(await memberIdsOf(s.target.id)).toEqual([]);
      expect((await issueRow(s.issues.cal.id))?.assigneeId).toBe(s.people.cal);
      expect(await changeCount()).toBe(before);
    });

    it('are validation_failed for a list that goes with the wrong access, a duplicate or an unknown key', async () => {
      const s = await setup();
      for (const args of [
        { access: 'private' },
        { access: 'public', member_ids: [] },
        { access: 'private', member_ids: [s.people.ana, s.people.ana] },
        { access: 'private', member_ids: ['someone'] },
        { access: 'private', member_ids: [], team_id: s.web.id },
        { access: 'secret' },
        {},
      ]) {
        expect(
          await run(owner(), 'project.set_access', { project_id: s.target.id, ...args }),
          JSON.stringify(args),
        ).toMatchObject({ status: 'rejected', code: 'validation_failed' });
        await impact(owner(), s.target.id, args).expect(400);
      }
      expect(await projectRow(s.target.id)).toMatchObject({ access: 'public' });
    });
  });

  describe('the dry run', () => {
    it('is for owners of the person’s current workspace, and 404 for a project they can’t see', async () => {
      const s = await setup();
      const closed = await createProject(database.db, { teamId: s.web.id, access: 'private' });
      await createProjectMember(database.db, { projectId: closed.id, userId: s.people.ben });
      const foreign = await createProject(database.db, { access: 'private' });
      const body = { access: 'private', member_ids: [] };

      await impact(s.people.ana, s.target.id, body).expect(403);
      await impact(s.people.ben, closed.id, { access: 'public' }).expect(403);
      await impact(s.people.ana, closed.id, { access: 'public' }).expect(404);
      await impact(nonMember(), s.target.id, body).expect(404);
      await impact(owner(), uuid7(), body).expect(404);
      await impact(owner(), foreign.id, body).expect(404);
      await impact(owner(), 'not-a-uuid', body).expect(400);
      for (const userId of [removedMember(), outsider()]) await impact(userId, s.target.id, body).expect(404);
      await request(app.getHttpServer()).post(`/api/projects/${s.target.id}/access-impact`).send(body).expect(401);
      await impact(owner(), s.target.id, body).expect(200);
    });

    it('counts every issue of the people who lose access, and none of the one who stays with two', async () => {
      const s = await setup();
      await database.db.update(issue).set({ assigneeId: s.people.ben }).where(eq(issue.id, s.issues.nobody.id));
      const { said } = await dryRunThenRun(s, [s.people.ben]);
      expect(said.unassignedIssues).toBe(3);
      expect(said.lostAccessUserIds).toEqual(sorted([s.people.ana, s.people.cal, s.people.dan]));
    });
  });

  describe('on the next pull', () => {
    const pull = (userId: string, from: Held) =>
      request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, userId)
        .send({ protocol_version: 1, workspace_id: workspaceId(), ...from });
    const answerOf = (body: unknown): Changes => {
      const answer = pullResponseSchema.parse(body);
      if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
      return answer;
    };
    const firstSync = async (userId: string): Promise<Held> => {
      const answer = answerOf(
        (await pull(userId, { cursor: null, held: { teams: [], projects: [] } }).expect(200)).body,
      );
      return { cursor: answer.cursor, held: { teams: answer.bootstrap.teams, projects: answer.bootstrap.projects } };
    };
    const idsOf = (answer: Changes, entity: string) =>
      answer.changes.filter((entry) => entry.entity === entity).map((entry) => entry.id);

    it('purges the project for each person not on the list, who then find nothing and are not_found by URL', async () => {
      const s = await setup();
      const held = new Map<string, Held>();
      for (const userId of [...Object.values(s.people), owner()]) held.set(userId, await firstSync(userId));
      for (const userId of Object.values(s.people)) expect(held.get(userId)?.held.projects).toContain(s.target.id);

      await makePrivate(owner(), s.target.id, [s.people.ana]);

      for (const key of ['ben', 'cal', 'dan'] as const) {
        const userId = s.people[key];
        const answer = answerOf((await pull(userId, held.get(userId) as Held).expect(200)).body);
        expect(answer.purge.projects).toEqual([s.target.id]);
        // Nothing of the project reaches them: not the project, not its rows, not the Activity of their unassignment.
        const text = JSON.stringify({ ...answer, purge: undefined });
        for (const hidden of [s.target.id, s.issues[key].id, s.said.id]) expect(text).not.toContain(hidden);
        // A fresh copy has none of it either, and the rows are not found by URL.
        const fresh = answerOf((await pull(userId, { cursor: null, held: { teams: [], projects: [] } })).body);
        expect(fresh.bootstrap.projects).not.toContain(s.target.id);
        expect(JSON.stringify(fresh)).not.toContain(s.issues[key].id);
        expect(await run(userId, 'issue.set_title', { issue_id: s.issues[key].id, title: 'Mine' })).toMatchObject({
          status: 'rejected',
          code: 'not_found',
        });
        expect(await run(userId, 'project.rename', { project_id: s.target.id, name: 'Mine' })).toMatchObject({
          status: 'rejected',
          code: 'not_found',
        });
      }

      // Ana, on the list, keeps it and gets the new member row. The owner gets the unassignments.
      const ana = answerOf((await pull(s.people.ana, held.get(s.people.ana) as Held).expect(200)).body);
      expect(ana.purge).toEqual({ projects: [], teams: [] });
      expect(idsOf(ana, 'project')).toEqual([s.target.id]);
      expect(idsOf(ana, 'project_member')).toHaveLength(1);
      const owners = answerOf((await pull(owner(), held.get(owner()) as Held).expect(200)).body);
      expect(owners.purge.projects).toEqual([]);
      expect(sorted(idsOf(owners, 'issue'))).toEqual(sorted([s.issues.ben.id, s.issues.cal.id, s.issues.dan.id]));
      expect(idsOf(owners, 'activity_event')).toHaveLength(3);
    });

    it('bootstraps the project for the people who gain it when it is made public', async () => {
      const s = await setup();
      await makePrivate(owner(), s.target.id, [s.people.ana]);
      const held = await firstSync(s.people.dan);
      expect(held.held.projects).not.toContain(s.target.id);

      await makePublic(owner(), s.target.id);

      const answer = answerOf((await pull(s.people.dan, held).expect(200)).body);
      expect(answer.purge).toEqual({ projects: [], teams: [] });
      expect(answer.bootstrap.projects).toEqual([s.target.id]);
      expect(idsOf(answer, 'project')).toEqual([s.target.id]);
      expect(idsOf(answer, 'issue')).toEqual(expect.arrayContaining(Object.values(s.issues).map((row) => row.id)));
    });
  });

  describe('races', () => {
    // Forced, not left to timing: the change counter is held, so the first push stops just before its commit.
    it('does not miss an issue moving into the project at the same time (D9)', async () => {
      const s = await setup();
      const other = await createProject(database.db, { teamId: s.web.id });
      const moving = await createIssue(database.db, {
        projectId: other.id,
        creatorId: owner(),
        assigneeId: s.people.cal,
      });

      const results = await whileLocked(
        holdCounter,
        () => run(owner(), 'issue.move', { issue_id: moving.id, project_id: s.target.id }),
        () => makePrivate(owner(), s.target.id, [s.people.ana]),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await issueRow(moving.id)).toMatchObject({ projectId: s.target.id, assigneeId: null });
      expect(await lostAccessEvents(moving.id)).toHaveLength(1);
    });

    it('a move that waits for the change unassigns on its own (D9)', async () => {
      const s = await setup();
      const other = await createProject(database.db, { teamId: s.web.id });
      const moving = await createIssue(database.db, {
        projectId: other.id,
        creatorId: owner(),
        assigneeId: s.people.cal,
      });

      const results = await whileLocked(
        holdCounter,
        () => makePrivate(owner(), s.target.id, [s.people.ana]),
        () => run(owner(), 'issue.move', { issue_id: moving.id, project_id: s.target.id }),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await issueRow(moving.id)).toMatchObject({ projectId: s.target.id, assigneeId: null });
    });

    it('is followed by a removal from the team that waited for it: the person is out of the project too', async () => {
      const s = await setup();
      const results = await whileLocked(
        holdCounter,
        () => makePrivate(owner(), s.target.id, [s.people.ana]),
        () => run(owner(), 'team_member.remove', { team_id: s.web.id, user_id: s.people.ana }),
      );
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      // Ana was on the list when it ran; the removal then took her out of the team and with it the project.
      expect(await memberIdsOf(s.target.id)).toEqual([]);
      expect(await viewersOf(s.target.id)).toEqual([owner()]);
      expect((await issueRow(s.issues.ana.id))?.assigneeId).toBeNull();
    });
  });
});
