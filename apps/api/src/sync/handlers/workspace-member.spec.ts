import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  currentUserSchema,
  type MutationEnvelope,
  type MutationResultEntry,
  type PullResponse,
  pullResponseSchema,
  pushResponseSchema,
  workspaceMemberRemovalImpactSchema,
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
  projectMember,
  teamMember,
  workspaceCounter,
  workspaceMember,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createComment,
  createCycle,
  createIssue,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';
import { mutationHandlers } from './index.js';

// The workspace member mutations (#94: `workspace_member.set_role`, `workspace_member.remove`) and the dry run of a
// removal, through the real endpoints: roles, the last owner (D10), D9 with its Activity, what stays, what the
// removed person's client is told, the races with a move, and that a member can do none of the owner actions.

let counter = 0;
const uuid7 = () => `0193f400-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('workspace member mutations', () => {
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

  /**
   * A workspace of its own for each test: two owners (Nora, Omar), Ana, a member of the Web and Other teams and of
   * Web's private project, and Ben, a member in no team. Ana and Omar each have an issue assigned in Web's public
   * project, in its private project and in Other's public project. Omar is a member of the Web team only, so as a
   * member he would see just its public project.
   */
  async function world() {
    const db = database.db;
    const workspaceId = (await createWorkspace(db)).id;
    const member = (role: 'owner' | 'member') => createWorkspaceMember(db, { workspaceId, role }).then((m) => m.userId);
    const nora = await member('owner');
    const omar = await member('owner');
    const ana = await member('member');
    const ben = await member('member');
    const web = await createTeam(db, { workspaceId });
    const other = await createTeam(db, { workspaceId });
    const secret = await createProject(db, { teamId: web.id, access: 'private' });
    const cycle = await createCycle(db, { teamId: web.id });
    await createTeamMember(db, { teamId: web.id, userId: ana });
    await createProjectMember(db, { projectId: secret.id, userId: ana });
    await createTeamMember(db, { teamId: other.id, userId: ana });
    await createTeamMember(db, { teamId: web.id, userId: omar });
    const assigned = async (userId: string) => ({
      inWeb: await createIssue(db, { projectId: web.defaultProjectId, assigneeId: userId }),
      inSecret: await createIssue(db, { projectId: secret.id, assigneeId: userId }),
      inOther: await createIssue(db, { projectId: other.defaultProjectId, assigneeId: userId }),
    });
    return {
      workspaceId,
      nora,
      omar,
      ana,
      ben,
      web,
      other,
      secret,
      cycle,
      anas: await assigned(ana),
      omars: await assigned(omar),
    };
  }
  type World = Awaited<ReturnType<typeof world>>;

  const pushAs = (w: World, userId: string, name: string, args: Record<string, unknown>) => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    return request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: w.workspaceId, client_id: uuid7(), mutations: [mutation] });
  };
  const run = async (
    w: World,
    userId: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<MutationResultEntry> => {
    const response = await pushAs(w, userId, name, args).expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  const setRole = (w: World, by: string, userId: string, role: string) =>
    run(w, by, 'workspace_member.set_role', { user_id: userId, role });
  const remove = (w: World, by: string, userId: string) => run(w, by, 'workspace_member.remove', { user_id: userId });

  const impact = (w: World, by: string, userId: string, workspaceId = w.workspaceId) =>
    request(app.getHttpServer())
      .get(`/api/workspaces/${workspaceId}/members/${userId}/removal-impact`)
      .set(TEST_USER_HEADER, by);

  const pull = (
    w: World,
    userId: string,
    cursor: string | null,
    held = { teams: [] as string[], projects: [] as string[] },
  ) =>
    request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: w.workspaceId, cursor, held });
  const changesOfAnswer = (body: unknown): Extract<PullResponse, { type: 'changes' }> => {
    const answer = pullResponseSchema.parse(body);
    if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
    return answer;
  };

  /** As in `team.spec.ts`: holds the rows `lock` takes while the pushes start one by one, each waiting. */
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
  const holdCounter = (w: World) => (tx: Transaction) =>
    tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, w.workspaceId)).for('update');

  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const changeCount = async () => (await database.db.select({ seq: change.seq }).from(change)).length;
  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const lostAccessEvents = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'assignee_changed')));
  const membershipOf = async (w: World, userId: string) => {
    const [row] = await database.db
      .select()
      .from(workspaceMember)
      .where(and(eq(workspaceMember.workspaceId, w.workspaceId), eq(workspaceMember.userId, userId)));
    if (!row) throw new Error('no membership');
    return row;
  };
  const markersOf = (userId: string) =>
    database.db.select().from(assignmentMarker).where(eq(assignmentMarker.userId, userId));

  describe('workspace_member.set_role', () => {
    it('promotes a member with a change, reduces nothing and unassigns nothing', async () => {
      const w = await world();
      const before = await membershipOf(w, w.ana);
      const result = await setRole(w, w.nora, w.ana, 'owner');
      expect(result).toMatchObject({ status: 'applied', result: {} });
      const after = await membershipOf(w, w.ana);
      expect(after).toMatchObject({ role: 'owner', removedAt: null });
      expect(after.updatedAt.getTime()).toBeGreaterThanOrEqual(before.updatedAt.getTime());
      expect((await changesOf(before.id)).map((row) => row.op)).toEqual(['upsert']);
      for (const lost of Object.values(w.anas)) expect((await issueRow(lost.id))?.assigneeId).toBe(w.ana);
      // The new owner can now do an owner action.
      expect(await setRole(w, w.ana, w.ben, 'owner')).toMatchObject({ status: 'applied' });
    });

    it('is a no-op for the role the person already has', async () => {
      const w = await world();
      const written = await changeCount();
      expect(await setRole(w, w.nora, w.ana, 'member')).toMatchObject({ status: 'applied', result: {} });
      expect(await setRole(w, w.nora, w.omar, 'owner')).toMatchObject({ status: 'applied', result: {} });
      expect(await changeCount()).toBe(written);
    });

    it('demotes an owner and applies D9: only what they can no longer see is unassigned, with Activity', async () => {
      const w = await world();
      const membership = await membershipOf(w, w.omar);
      expect(await setRole(w, w.nora, w.omar, 'member')).toMatchObject({ status: 'applied', result: {} });
      expect(await membershipOf(w, w.omar)).toMatchObject({ role: 'member', removedAt: null });
      expect((await changesOf(membership.id)).map((row) => row.op)).toEqual(['upsert']);

      // Web's public project is still his through the team; the private one and the other team's are not.
      expect((await issueRow(w.omars.inWeb.id))?.assigneeId).toBe(w.omar);
      for (const lost of [w.omars.inSecret, w.omars.inOther]) {
        expect((await issueRow(lost.id))?.assigneeId).toBeNull();
        const events = await lostAccessEvents(lost.id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ actorId: w.nora, data: { from: w.omar, to: null, reason: 'lost_access' } });
        expect((await changesOf(lost.id)).map((row) => row.op)).toEqual(['upsert']);
      }
      expect(await lostAccessEvents(w.omars.inWeb.id)).toEqual([]);
      expect((await markersOf(w.omar)).map((row) => row.issueId)).toEqual([w.omars.inWeb.id]);
      // Nobody else's issues are touched.
      for (const kept of Object.values(w.anas)) expect((await issueRow(kept.id))?.assigneeId).toBe(w.ana);
    });

    it('purges what a demoted owner no longer sees on their next pull', async () => {
      const w = await world();
      const first = changesOfAnswer((await pull(w, w.omar, null).expect(200)).body);
      expect(first.bootstrap.teams).toEqual(expect.arrayContaining([w.web.id, w.other.id]));
      expect(first.bootstrap.projects).toEqual(expect.arrayContaining([w.secret.id, w.other.defaultProjectId]));

      await setRole(w, w.nora, w.omar, 'member');

      const next = changesOfAnswer(
        (
          await pull(w, w.omar, first.cursor, {
            teams: first.bootstrap.teams,
            projects: first.bootstrap.projects,
          }).expect(200)
        ).body,
      );
      expect(next.purge.teams).toEqual([w.other.id]);
      expect([...next.purge.projects].sort()).toEqual([w.secret.id, w.other.defaultProjectId].sort());
      const text = JSON.stringify({ ...next, purge: undefined });
      expect(text).not.toContain(w.omars.inSecret.id);
      expect(text).not.toContain(w.omars.inOther.id);
    });

    it('refuses to demote the last owner, themselves included, and writes nothing', async () => {
      const w = await world();
      await setRole(w, w.nora, w.omar, 'member');
      const written = await changeCount();
      expect(await setRole(w, w.nora, w.nora, 'member')).toMatchObject({ status: 'rejected', code: 'last_owner' });
      expect(await membershipOf(w, w.nora)).toMatchObject({ role: 'owner', removedAt: null });
      expect(await changeCount()).toBe(written);
    });

    it('lets an owner demote themselves while another owner remains, and the rest of their push is not_found', async () => {
      const w = await world();
      expect(await setRole(w, w.nora, w.nora, 'member')).toMatchObject({ status: 'applied' });
      expect(await membershipOf(w, w.nora)).toMatchObject({ role: 'member' });
      expect(await setRole(w, w.nora, w.ana, 'owner')).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await setRole(w, w.omar, w.nora, 'owner')).toMatchObject({ status: 'applied' });
    });

    it('is not_found for someone who was never in the workspace, membership_invalid for a former member', async () => {
      const w = await world();
      const stranger = await createWorkspaceMember(database.db, { role: 'member' });
      expect(await setRole(w, w.nora, stranger.userId, 'owner')).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect(await setRole(w, w.nora, uuid7(), 'owner')).toMatchObject({ status: 'rejected', code: 'not_found' });
      await remove(w, w.nora, w.ben);
      expect(await setRole(w, w.nora, w.ben, 'owner')).toMatchObject({
        status: 'rejected',
        code: 'membership_invalid',
      });
      expect(await membershipOf(w, w.ben)).toMatchObject({ role: 'member' });
    });

    it('fails validation for a role that does not exist', async () => {
      const w = await world();
      expect(await setRole(w, w.nora, w.ana, 'admin')).toMatchObject({ status: 'rejected', code: 'validation_failed' });
    });

    it('two owners demoting each other at once leave one owner', async () => {
      const w = await world();
      const results = await whileLocked(
        holdCounter(w),
        () => setRole(w, w.nora, w.omar, 'member'),
        () => setRole(w, w.omar, w.nora, 'member'),
      );
      expect(results.map((result) => result.status)).toEqual(['applied', 'rejected']);
      const owners = (
        await database.db.select().from(workspaceMember).where(eq(workspaceMember.workspaceId, w.workspaceId))
      ).filter((row) => row.role === 'owner' && row.removedAt === null);
      expect(owners.map((row) => row.userId)).toEqual([w.nora]);
    });
  });

  describe('workspace_member.remove', () => {
    it('sets removed_at, deletes the team and project memberships and unassigns every issue (D9), with Activity', async () => {
      const w = await world();
      const membership = await membershipOf(w, w.ana);
      const [inTeam] = await database.db.select().from(teamMember).where(eq(teamMember.userId, w.ana));
      const [inProject] = await database.db.select().from(projectMember).where(eq(projectMember.userId, w.ana));
      expect(inTeam && inProject).toBeTruthy();
      // What stays: her comment, her created issue, her Activity.
      const hers = await createIssue(database.db, { projectId: w.web.defaultProjectId, creatorId: w.ana });
      const herComment = await createComment(database.db, { issueId: hers.id, authorId: w.ana, body: 'Ana was here' });
      const herActivity = await database.db.select().from(activityEvent).where(eq(activityEvent.actorId, w.ana));
      expect(herActivity.length).toBeGreaterThan(0);

      // The dry run first: it agrees with the removal, and changes nothing.
      const written = await changeCount();
      const dryRun = await impact(w, w.nora, w.ana).expect(200);
      expect(workspaceMemberRemovalImpactSchema.parse(dryRun.body)).toEqual({
        lostProjects: 3,
        lostPrivateProjects: 1,
        unassignedIssues: 3,
      });
      expect(dryRun.headers['cache-control']).toBe('no-store');
      expect(await membershipOf(w, w.ana)).toMatchObject({ removedAt: null });
      expect((await issueRow(w.anas.inWeb.id))?.assigneeId).toBe(w.ana);
      expect(await changeCount()).toBe(written);

      expect(await remove(w, w.nora, w.ana)).toMatchObject({ status: 'applied', result: {} });
      const after = await membershipOf(w, w.ana);
      expect(after.removedAt).toBeInstanceOf(Date);
      expect(after.role).toBe('member');
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, w.ana))).toEqual([]);
      expect(await database.db.select().from(projectMember).where(eq(projectMember.userId, w.ana))).toEqual([]);
      expect((await changesOf(membership.id)).map((row) => row.op)).toEqual(['upsert']);
      expect((await changesOf(inTeam?.id ?? '')).map(({ op, teamId }) => ({ op, teamId }))).toEqual([
        { op: 'delete', teamId: w.web.id },
      ]);
      expect((await changesOf(inProject?.id ?? '')).map(({ op, projectId }) => ({ op, projectId }))).toEqual([
        { op: 'delete', projectId: w.secret.id },
      ]);

      for (const lost of Object.values(w.anas)) {
        expect((await issueRow(lost.id))?.assigneeId).toBeNull();
        const events = await lostAccessEvents(lost.id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ actorId: w.nora, data: { from: w.ana, to: null, reason: 'lost_access' } });
        expect((await changesOf(lost.id)).map((row) => row.op)).toEqual(['upsert']);
      }
      expect(await markersOf(w.ana)).toEqual([]);
      // Others keep theirs.
      for (const kept of Object.values(w.omars)) expect((await issueRow(kept.id))?.assigneeId).toBe(w.omar);

      // Comments, Activity and the issues she created stay (D9).
      expect((await issueRow(hers.id))?.creatorId).toBe(w.ana);
      expect(await database.db.select().from(comment).where(eq(comment.id, herComment.id))).toHaveLength(1);
      const stillThere = await database.db.select().from(activityEvent).where(eq(activityEvent.actorId, w.ana));
      expect(stillThere.length).toBeGreaterThanOrEqual(herActivity.length);

      // Removing her again is a no-op, and the dry run says so.
      const afterwards = await changeCount();
      expect(await remove(w, w.nora, w.ana)).toMatchObject({ status: 'applied', result: {} });
      expect(await changeCount()).toBe(afterwards);
      expect((await impact(w, w.nora, w.ana).expect(200)).body).toEqual({
        lostProjects: 0,
        lostPrivateProjects: 0,
        unassignedIssues: 0,
      });
    });

    it('removes an owner too: the dry run counts every project, and all their issues are unassigned', async () => {
      const w = await world();
      expect((await impact(w, w.nora, w.omar).expect(200)).body).toEqual({
        lostProjects: 3,
        lostPrivateProjects: 1,
        unassignedIssues: 3,
      });
      expect(await remove(w, w.nora, w.omar)).toMatchObject({ status: 'applied' });
      for (const lost of Object.values(w.omars)) {
        expect((await issueRow(lost.id))?.assigneeId).toBeNull();
        expect(await lostAccessEvents(lost.id)).toHaveLength(1);
      }
      expect(await membershipOf(w, w.omar)).toMatchObject({ role: 'owner' });
    });

    it('removes a member with no team: nothing to unassign', async () => {
      const w = await world();
      expect((await impact(w, w.nora, w.ben).expect(200)).body).toEqual({
        lostProjects: 0,
        lostPrivateProjects: 0,
        unassignedIssues: 0,
      });
      expect(await remove(w, w.nora, w.ben)).toMatchObject({ status: 'applied' });
      expect((await membershipOf(w, w.ben)).removedAt).toBeInstanceOf(Date);
    });

    it('refuses to remove the last owner, themselves included, and writes nothing', async () => {
      const w = await world();
      const written = await changeCount();
      expect(await remove(w, w.nora, w.omar)).toMatchObject({ status: 'applied' });
      const afterFirst = await changeCount();
      expect(afterFirst).toBeGreaterThan(written);

      expect(await remove(w, w.nora, w.nora)).toMatchObject({ status: 'rejected', code: 'last_owner' });
      expect(await membershipOf(w, w.nora)).toMatchObject({ role: 'owner', removedAt: null });
      expect(await changeCount()).toBe(afterFirst);
      expect(await remove(w, w.nora, w.nora)).toMatchObject({ status: 'rejected', code: 'last_owner' });
    });

    it('lets an owner remove themselves while another owner remains; the rest of their push is not_found', async () => {
      const w = await world();
      const body = {
        protocol_version: 1,
        workspace_id: w.workspaceId,
        client_id: uuid7(),
        mutations: [
          { mutation_id: uuid7(), name: 'workspace_member.remove', args: { user_id: w.nora } },
          { mutation_id: uuid7(), name: 'workspace_member.remove', args: { user_id: w.ben } },
        ],
      };
      const response = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, w.nora)
        .send(body);
      const parsed = pushResponseSchema.parse(response.body);
      if (parsed.type !== 'results') throw new Error('expected results');
      expect(parsed.results.map((result) => result.status)).toEqual(['applied', 'rejected']);
      expect(parsed.results[1]).toMatchObject({ code: 'not_found' });
      expect((await membershipOf(w, w.nora)).removedAt).toBeInstanceOf(Date);
      expect((await membershipOf(w, w.ben)).removedAt).toBeNull();
    });

    it('is not_found for someone who was never in the workspace, and does not touch their own workspace', async () => {
      const w = await world();
      const stranger = await createWorkspaceMember(database.db, { role: 'owner' });
      expect(await remove(w, w.nora, stranger.userId)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await remove(w, w.nora, uuid7())).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect((await membershipOf({ ...w, workspaceId: stranger.workspaceId }, stranger.userId)).removedAt).toBeNull();
    });

    it('tells the removed person’s client: pull and push are 404 not_found, the session still works', async () => {
      const w = await world();
      const first = changesOfAnswer((await pull(w, w.ana, null).expect(200)).body);
      expect(first.bootstrap.teams).toContain(w.web.id);
      expect(first.changes.filter((c) => c.entity === 'assignment_marker')).toHaveLength(3);

      expect(await remove(w, w.nora, w.ana)).toMatchObject({ status: 'applied' });

      for (const held of [first.bootstrap, { teams: [], projects: [] }]) {
        const response = await pull(w, w.ana, held === first.bootstrap ? first.cursor : null, {
          teams: held.teams,
          projects: held.projects,
        }).expect(404);
        expect(response.body.code).toBe('not_found');
        expect(JSON.stringify(response.body)).not.toContain(w.web.id);
      }
      const rejected = await pushAs(w, w.ana, 'workspace.rename', { name: 'Mine now' }).expect(404);
      expect(rejected.body.code).toBe('not_found');
      // Their session is not revoked (data-model.md): they are signed in, in no workspace.
      const me = await request(app.getHttpServer()).get('/api/auth/me').set(TEST_USER_HEADER, w.ana).expect(200);
      expect(currentUserSchema.parse(me.body)).toMatchObject({ user: { id: w.ana }, workspace: null });
    });

    it('reaches the owners’ and members’ next pull as a former member, without the removed person’s team rows', async () => {
      const w = await world();
      const first = changesOfAnswer((await pull(w, w.ben, null).expect(200)).body);
      const membership = await membershipOf(w, w.ana);
      // The list of members is the synced rows, for every current member, owner or not.
      const everyone = await Promise.all([w.nora, w.omar, w.ana, w.ben].map((userId) => membershipOf(w, userId)));
      const listed = first.changes.filter((c) => c.entity === 'workspace_member').map((c) => c.id);
      expect(listed).toEqual(expect.arrayContaining(everyone.map((row) => row.id)));
      expect(first.changes.filter((c) => c.entity === 'user').map((c) => c.id)).toEqual(
        expect.arrayContaining([w.nora, w.omar, w.ana, w.ben]),
      );

      await remove(w, w.nora, w.ana);
      const next = changesOfAnswer(
        (
          await pull(w, w.ben, first.cursor, {
            teams: first.bootstrap.teams,
            projects: first.bootstrap.projects,
          }).expect(200)
        ).body,
      );
      const row = next.changes.find((c) => c.entity === 'workspace_member' && c.id === membership.id);
      expect(row).toMatchObject({ op: 'upsert', row: { user_id: w.ana, removed_at: expect.any(String) } });
    });

    it('does not miss an issue moving into a project the person sees at the same time (D9)', async () => {
      for (const [name, act] of [
        ['remove', (w: World) => remove(w, w.nora, w.omar)],
        ['demote', (w: World) => setRole(w, w.nora, w.omar, 'member')],
      ] as const) {
        for (const moveFirst of [true, false]) {
          const w = await world();
          const moving = await createIssue(database.db, { projectId: w.web.defaultProjectId, assigneeId: w.omar });
          const move = () =>
            run(w, w.nora, 'issue.move', { issue_id: moving.id, project_id: w.other.defaultProjectId });
          const results = await whileLocked(
            holdCounter(w),
            ...(moveFirst ? [move, () => act(w)] : [() => act(w), move]),
          );
          expect(
            results.map((result) => result.status),
            `${name}, move first: ${moveFirst}`,
          ).toEqual(['applied', 'applied']);
          expect(await issueRow(moving.id), `${name}, move first: ${moveFirst}`).toMatchObject({
            projectId: w.other.defaultProjectId,
            assigneeId: null,
          });
        }
      }
    });
  });

  describe('GET /api/workspaces/:workspaceId/members/:userId/removal-impact', () => {
    it('answers owners only: 403 for a member, 404 for a former member or another workspace’s person', async () => {
      const w = await world();
      await impact(w, w.nora, w.ana).expect(200);
      await impact(w, w.omar, w.ana).expect(200);
      await impact(w, w.ana, w.ben).expect(403);
      await impact(w, w.ben, w.ana).expect(403);
      await remove(w, w.nora, w.ben);
      const response = await impact(w, w.ben, w.ana).expect(404);
      expect(response.body.code).toBe('not_found');
      const outsider = await createWorkspaceMember(database.db, { role: 'owner' });
      await impact(w, outsider.userId, w.ana).expect(404);
      await impact(w, w.nora, w.ana, outsider.workspaceId).expect(404);
      await impact(w, w.nora, w.ana, 'not-a-uuid').expect(400);
      await impact(w, w.nora, 'not-a-uuid').expect(400);
    });

    it('answers all zero for someone who is not a current member, whoever they are', async () => {
      const w = await world();
      const stranger = await createWorkspaceMember(database.db, { role: 'owner' });
      for (const id of [stranger.userId, uuid7()]) {
        expect((await impact(w, w.nora, id).expect(200)).body).toEqual({
          lostProjects: 0,
          lostPrivateProjects: 0,
          unassignedIssues: 0,
        });
      }
    });

    it('needs a session', async () => {
      const w = await world();
      await request(app.getHttpServer())
        .get(`/api/workspaces/${w.workspaceId}/members/${w.ana}/removal-impact`)
        .expect(401);
    });
  });

  // "A member can't perform any owner action (test over all owner endpoints)": every mutation that has a handler is
  // listed as owner-only or as open to members, so a new one can't be left out, and each owner-only one is sent by a
  // member of the workspace who sees everything it names.
  describe('owner actions', () => {
    const memberMutations = [
      'issue.create',
      'issue.set_title',
      'issue.set_description',
      'issue.set_status',
      'issue.set_priority',
      'issue.set_assignee',
      'issue.set_due_date',
      'issue.set_parent',
      'issue.set_cycle',
      'issue.move',
      'issue.add_label',
      'issue.remove_label',
      'issue_relation.add',
      'issue_relation.remove',
      'comment.create',
      'comment.edit',
      'comment.delete',
      'label.create',
      'saved_view.create',
      'saved_view.update',
      'saved_view.delete',
      'saved_view.set_sharing',
      'assignment.mark_seen',
      'assignment.mark_all_seen',
      'notification.mark_read',
      'notification.mark_unread',
      'notification.mark_all_read',
      'issue.subscribe',
      'issue.unsubscribe',
      'notification_preference.set',
      'preference.set_group_collapsed',
      'user.set_name',
    ];

    it('lists every implemented mutation as owner-only or open to members', async () => {
      const w = await world();
      const ownerOnly = Object.keys(ownerActions(w));
      expect([...ownerOnly, ...memberMutations].sort()).toEqual(Object.keys(mutationHandlers).sort());
    });

    function ownerActions(w: World): Record<string, Record<string, unknown>> {
      const project = { id: uuid7(), team_id: w.web.id, name: 'Docs', prefix: 'DOCS' };
      return {
        'workspace.rename': { name: 'Mine now' },
        'workspace_member.set_role': { user_id: w.ben, role: 'owner' },
        'workspace_member.remove': { user_id: w.ben },
        'team.create': { id: uuid7(), name: 'New', default_project: { id: uuid7(), prefix: 'NEWT' }, member_ids: [] },
        'team.rename': { team_id: w.web.id, name: 'Renamed' },
        'team.set_cycle_settings': { team_id: w.web.id, cycles_enabled: true },
        'cycle.rename': { cycle_id: w.cycle.id, name: 'Renamed' },
        'team_member.add': { team_id: w.web.id, user_id: w.ben },
        'team_member.remove': { team_id: w.web.id, user_id: w.omar },
        'project.create': { ...project, access: 'public' },
        'project.rename': { project_id: w.secret.id, name: 'Renamed' },
        'project.set_access': { project_id: w.secret.id, access: 'public' },
        'project.archive': { project_id: w.secret.id },
        'project_member.add': { project_id: w.secret.id, user_id: w.omar },
        'project_member.remove': { project_id: w.secret.id, user_id: w.ana },
      };
    }

    it('are all forbidden for a member who sees what they name, and change nothing', async () => {
      const w = await world();
      const written = await changeCount();
      for (const [name, args] of Object.entries(ownerActions(w))) {
        expect(await run(w, w.ana, name, args), name).toMatchObject({ status: 'rejected', code: 'forbidden' });
      }
      expect(await changeCount()).toBe(written);
      expect(await membershipOf(w, w.ben)).toMatchObject({ role: 'member', removedAt: null });
      expect(await membershipOf(w, w.ana)).toMatchObject({ role: 'member', removedAt: null });
    });

    it('also for a member who names themselves', async () => {
      const w = await world();
      expect(await setRole(w, w.ana, w.ana, 'owner')).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await remove(w, w.ana, w.ana)).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await membershipOf(w, w.ana)).toMatchObject({ role: 'member', removedAt: null });
    });

    it('the dry runs are owner-only too', async () => {
      const w = await world();
      await impact(w, w.ana, w.ben).expect(403);
      await request(app.getHttpServer())
        .get(`/api/teams/${w.web.id}/members/${w.omar}/removal-impact`)
        .set(TEST_USER_HEADER, w.ana)
        .expect(403);
    });
  });
});
