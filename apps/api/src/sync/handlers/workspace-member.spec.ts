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
import { and, asc, eq, gt, sql } from 'drizzle-orm';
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
  initiative,
  issue,
  notification,
  projectMember,
  teamMember,
  teamStatus,
  workspaceCounter,
  workspaceMember,
} from '../../database/schema.js';
import { recordQueries } from '../../test/budget.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createComment,
  createCycle,
  createInitiative,
  createIssue,
  createLabel,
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
    // One of the six every team starts with.
    const [status] = await db.select({ id: teamStatus.id }).from(teamStatus).where(eq(teamStatus.teamId, web.id));
    if (!status) throw new Error('the team has no status');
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
      statusId: status.id,
      labelId: (await createLabel(db, { workspaceId })).id,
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

  describe('workspace.leave (#700)', () => {
    const leave = (w: World, userId: string) => run(w, userId, 'workspace.leave', {});

    it('takes a member out as a removal would, and their next pull is not found', async () => {
      const w = await world();
      expect(await leave(w, w.ana)).toMatchObject({ status: 'applied', result: {} });
      expect((await membershipOf(w, w.ana)).removedAt).toBeInstanceOf(Date);
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, w.ana))).toEqual([]);
      expect(await database.db.select().from(projectMember).where(eq(projectMember.userId, w.ana))).toEqual([]);
      for (const { id } of Object.values(w.anas)) {
        expect((await issueRow(id))?.assigneeId).toBeNull();
        expect(await lostAccessEvents(id)).toMatchObject([{ actorId: w.ana }]);
      }
      // Nothing of anyone else's.
      expect((await issueRow(w.omars.inWeb.id))?.assigneeId).toBe(w.omar);
      await pull(w, w.ana, null).expect(404);
    });

    it('lets an owner leave while another stays, and refuses the last one', async () => {
      const w = await world();
      expect(await leave(w, w.omar)).toMatchObject({ status: 'applied' });
      const written = await changeCount();
      expect(await leave(w, w.nora)).toMatchObject({ status: 'rejected', code: 'last_owner' });
      expect(await membershipOf(w, w.nora)).toMatchObject({ role: 'owner', removedAt: null });
      expect(await changeCount()).toBe(written);
    });

    it('two owners leaving at once leave one', async () => {
      const w = await world();
      const results = await whileLocked(
        holdCounter(w),
        () => leave(w, w.nora),
        () => leave(w, w.omar),
      );
      expect(results.map((result) => result.status).sort()).toEqual(['applied', 'rejected']);
      const owners = [await membershipOf(w, w.nora), await membershipOf(w, w.omar)];
      expect(owners.filter((owner) => owner.removedAt === null)).toHaveLength(1);
    });

    it('takes no arguments: nobody can be made to leave through it', async () => {
      const w = await world();
      expect(await run(w, w.ben, 'workspace.leave', { user_id: w.ana })).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
      expect((await membershipOf(w, w.ana)).removedAt).toBeNull();
    });
  });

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
      expect(await setRole(w, w.nora, w.ana, 'superuser')).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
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

    // A guest who becomes more is sent the rows they never had. That happens after this workspace's counter is locked,
    // so it must wait for nothing that a writer can hold while it waits for this counter.
    describe('of a guest', () => {
      const guestOf = async (w: World) =>
        (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'guest' })).userId;

      /** Holds the rows `lock` takes until the push is done: a push that waits for them fails the test. */
      const whileHeld = async (
        lock: (tx: Transaction) => PromiseLike<unknown>,
        push: () => Promise<MutationResultEntry>,
      ) => {
        let done = false;
        let running: Promise<MutationResultEntry> | undefined;
        try {
          await database.db.transaction(async (tx) => {
            await lock(tx);
            running = push().finally(() => {
              done = true;
            });
            await expect.poll(() => done, { timeout: 4_000 }).toBe(true);
          });
        } finally {
          await running;
        }
        return running;
      };

      const sentIn = async (workspaceId: string, entity: 'user' | 'initiative') =>
        (
          await database.db
            .select({ id: change.entityId })
            .from(change)
            .where(and(eq(change.workspaceId, workspaceId), eq(change.entity, entity)))
        ).map((row) => row.id);

      it('sends the people to this workspace only, without the counter of another of theirs', async () => {
        const w = await world();
        const guest = await guestOf(w);
        const { id: elsewhere } = await createWorkspace(database.db);
        await createWorkspaceMember(database.db, { workspaceId: elsewhere, userId: w.ana });

        const result = await whileHeld(holdCounter({ ...w, workspaceId: elsewhere }), () =>
          setRole(w, w.nora, guest, 'member'),
        );

        expect(result).toMatchObject({ status: 'applied' });
        const members = await database.db
          .select({ userId: workspaceMember.userId })
          .from(workspaceMember)
          .where(eq(workspaceMember.workspaceId, w.workspaceId));
        expect((await sentIn(w.workspaceId, 'user')).sort()).toEqual(members.map((row) => row.userId).sort());
        expect(await sentIn(elsewhere, 'user')).toEqual([]);
      });

      it('sends the initiatives without locking them, as a delete of one holds its row', async () => {
        const w = await world();
        const guest = await guestOf(w);
        const { id } = await createInitiative(database.db, { workspaceId: w.workspaceId, creatorId: w.nora });

        const result = await whileHeld(
          (tx) => tx.select().from(initiative).where(eq(initiative.id, id)).for('update'),
          () => setRole(w, w.nora, guest, 'member'),
        );

        expect(result).toMatchObject({ status: 'applied' });
        expect(await sentIn(w.workspaceId, 'initiative')).toEqual([id]);
      });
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

  // D9 works on the whole set at once (#607). What it writes is what one issue at a time wrote: the same rows, in issue
  // id order, the change writer's chunks included.
  describe('unassigning many issues at once (D9)', () => {
    /**
     * `count` more issues of Ana's in Web's public project, with their markers, inserted in one statement each. The
     * markers go in against id order, so a statement that returns them as stored returns them in the wrong order.
     */
    async function assignMany(w: World, count: number): Promise<void> {
      await database.db.execute(sql`
        insert into ${issue} (project_id, creator_id, assignee_id, number, title)
        select ${w.web.defaultProjectId}, ${w.ana}, ${w.ana}, 1000 + n, 'Bulk ' || n
        from generate_series(1, ${count}::int) as n`);
      await database.db.execute(sql`
        insert into ${assignmentMarker} (issue_id, user_id, assigned_at)
        select id, assignee_id, now() from ${issue}
        where ${issue.projectId} = ${w.web.defaultProjectId} and ${issue.assigneeId} = ${w.ana} and ${issue.number} > 1000
        order by id desc`);
    }

    /** What a removal of Ana has to take away: her issues and their markers, both in issue id order. */
    async function assignedToAna(w: World) {
      const issues = await database.db
        .select({ id: issue.id, projectId: issue.projectId })
        .from(issue)
        .where(eq(issue.assigneeId, w.ana))
        .orderBy(issue.id);
      const markers = new Map((await markersOf(w.ana)).map((row) => [row.issueId, row.id]));
      return issues.map((row) => ({ ...row, markerId: markers.get(row.id) ?? '' }));
    }

    const lastSeq = async (w: World) => {
      const [counter] = await database.db
        .select({ lastSeq: workspaceCounter.lastSeq })
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, w.workspaceId));
      return counter?.lastSeq ?? 0;
    };

    /** Asserts the whole journal, Activity and notifications of the removal of Ana, who had `lost` assigned. */
    async function expectRemovalWrote(w: World, lost: Awaited<ReturnType<typeof assignedToAna>>, since: number) {
      const written = await database.db
        .select()
        .from(change)
        .where(and(eq(change.workspaceId, w.workspaceId), gt(change.seq, since)))
        .orderBy(asc(change.seq));
      expect(written.map((row) => row.seq)).toEqual(written.map((_, index) => since + index + 1));

      // Her membership, two team memberships and one project membership come first.
      const memberships = written.slice(0, 4);
      expect(memberships.map((row) => `${row.entity} ${row.op}`)).toEqual([
        'workspace_member upsert',
        'team_member delete',
        'team_member delete',
        'project_member delete',
      ]);

      const events = await database.db
        .select()
        .from(activityEvent)
        .where(and(eq(activityEvent.actorId, w.nora), eq(activityEvent.kind, 'assignee_changed')))
        .orderBy(activityEvent.id);
      // One entry per issue, their ids ascending with the issues'.
      expect(events.map((row) => row.issueId)).toEqual(lost.map((row) => row.id));
      for (const event of events) {
        expect(event.data).toStrictEqual({ from: w.ana, to: null, reason: 'lost_access' });
        expect(event.commentId).toBeNull();
      }
      expect(new Set(events.map((row) => row.createdAt.getTime())).size).toBe(1);

      const expected = [
        ...lost.map((row) => ['issue', 'upsert', row.id, row.projectId, null]),
        ...lost.map((row) => ['assignment_marker', 'delete', row.markerId, row.projectId, w.ana]),
        ...lost.map((row, index) => ['activity_event', 'upsert', events[index]?.id, row.projectId, null]),
      ];
      expect(
        written.slice(4).map((row) => [row.entity, row.op, row.entityId, row.projectId, row.userId]),
      ).toStrictEqual(expected);
      expect(written.every((row) => row.teamId === null || row.entity === 'team_member')).toBe(true);
      expect(written.every((row) => row.refProjectId === null)).toBe(true);

      expect(await markersOf(w.ana)).toEqual([]);
      expect(await database.db.select().from(issue).where(eq(issue.assigneeId, w.ana))).toEqual([]);
      expect(await database.db.select().from(notification).where(eq(notification.workspaceId, w.workspaceId))).toEqual(
        [],
      );
    }

    it('writes one journal row per issue, marker and entry, in issue id order, and no notification', async () => {
      const w = await world();
      await assignMany(w, 20);
      const lost = await assignedToAna(w);
      expect(lost).toHaveLength(23);
      const since = await lastSeq(w);
      expect(await remove(w, w.nora, w.ana)).toMatchObject({ status: 'applied' });
      await expectRemovalWrote(w, lost, since);
    });

    it('takes under 55 queries for 10,000 assigned issues', { timeout: 120_000 }, async () => {
      const w = await world();
      // With her three, 10,000: two chunks of the change writer.
      await assignMany(w, 9_997);
      const lost = await assignedToAna(w);
      expect(lost).toHaveLength(10_000);
      const since = await lastSeq(w);
      const sent = recordQueries();
      try {
        expect(await remove(w, w.nora, w.ana)).toMatchObject({ status: 'applied' });
      } finally {
        sent.stop();
      }
      // The transaction, which holds the locks. What the request does around it doesn't depend on the issues.
      const texts = sent.queries.map((query) => query.text);
      const transaction = texts.slice(texts.indexOf('begin'), texts.indexOf('commit') + 1);
      expect(transaction.length).toBeGreaterThan(2);
      expect(transaction.length).toBeLessThan(55);
      await expectRemovalWrote(w, lost, since);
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
      'initiative.create',
      'initiative.update',
      'initiative.delete',
      'initiative.add_project',
      'initiative.remove_project',
      'initiative.subscribe',
      'initiative.unsubscribe',
      'initiative_update.create',
      'initiative_update.edit',
      'initiative_update.delete',
      'issue.create',
      'issue.set_title',
      'issue.set_description',
      'issue.set_status',
      'issue.set_priority',
      'issue.set_assignee',
      'issue.set_due_date',
      'issue.set_estimate',
      'issue.set_parent',
      'issue.set_cycle',
      'issue.move',
      'issue.delete',
      'issue.restore',
      'issue.archive',
      'issue.unarchive',
      'issue.add_label',
      'issue.remove_label',
      'issue_relation.add',
      'issue_relation.remove',
      'comment.create',
      'comment.edit',
      'comment.delete',
      'comment.set_resolved',
      'reaction.add',
      'reaction.remove',
      'label.create',
      'label.update',
      // Of a team; the workspace's own templates are the owners' (`issue-template.spec.ts`).
      'issue_template.create',
      'issue_template.update',
      'issue_template.delete',
      'saved_view.create',
      'saved_view.update',
      'saved_view.delete',
      'saved_view.set_sharing',
      'saved_view.set_display',
      // The creator's own (`dashboard.spec.ts`).
      'dashboard.create',
      'dashboard.rename',
      'dashboard.add_chart',
      'dashboard.remove_chart',
      'dashboard.set_sharing',
      'dashboard.delete',
      'assignment.mark_seen',
      'assignment.mark_all_seen',
      'notification.mark_read',
      'notification.mark_unread',
      'notification.mark_all_read',
      'notification.snooze',
      'notification.delete',
      'notification.delete_all',
      'notification.set_archived',
      'notification.archive_all',
      'issue.set_reminder',
      'issue.subscribe',
      'issue.unsubscribe',
      'notification_preference.set',
      'preference.set_group_collapsed',
      'favorite.add',
      'favorite.remove',
      'favorite.move',
      'user.set_name',
      'workspace.leave',
      'team.join',
      'team.leave',
      'issue.set_milestone',
      'project.set_overview',
      'milestone.create',
      'milestone.update',
      'milestone.delete',
      'project_update.create',
      'project_update.edit',
      'project_update.delete',
      'issue.snooze',
      'issue.mark_duplicate',
      'document.create',
      'document.set_title',
      'document.set_content',
      'document.set_appearance',
      'document.react',
      'document.move',
      'document.delete',
      'document.restore',
      'document.subscribe',
      'document.unsubscribe',
      'document_template.create',
      'document_template.update',
      'document_template.delete',
      'document_comment.create',
      'document_comment.edit',
      'document_comment.delete',
      'document_comment.set_resolved',
      'document_comment.react',
      'project_update_comment.create',
      'project_update_comment.edit',
      'project_update_comment.delete',
      'project_update_reaction.add',
      'project_update_reaction.remove',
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
        'workspace.delete': { name: 'Any' },
        'workspace.restore': {},
        'workspace_member.set_role': { user_id: w.ben, role: 'owner' },
        'workspace_member.remove': { user_id: w.ben },
        'team.create': { id: uuid7(), name: 'New', default_project: { id: uuid7(), prefix: 'NEWT' }, member_ids: [] },
        'team.rename': { team_id: w.web.id, name: 'Renamed' },
        'team.set_access': { team_id: w.web.id, access: 'public' },
        'team.set_parent': { team_id: w.web.id, parent_id: null },
        'team.set_cycle_settings': { team_id: w.web.id, cycles_enabled: true },
        'team.set_estimate_scale': { team_id: w.web.id, scale: 'linear' },
        'team.set_lifecycle_settings': { team_id: w.web.id, auto_close_months: 3 },
        'team.set_triage': { team_id: w.web.id, enabled: true },
        'team.set_sla_rules': { team_id: w.web.id, urgent: 4 },
        'label.delete': { label_id: w.labelId },
        'label.merge': { label_id: w.labelId, into_label_id: w.labelId },
        'cycle.rename': { cycle_id: w.cycle.id, name: 'Renamed' },
        'team.set_cycle_options': { team_id: w.web.id, auto_add: true },
        'cycle.set_description': { cycle_id: w.cycle.id, description: 'Goal' },
        'cycle.set_dates': { cycle_id: w.cycle.id, starts_on: '2099-02-02', ends_on: '2099-02-15' },
        'cycle.end': { cycle_id: w.cycle.id },
        'team_status.create': { id: uuid7(), team_id: w.web.id, category: 'todo', name: 'Ready' },
        'team_status.update': { id: w.statusId, name: 'Ready' },
        'team_status.delete': { id: w.statusId },
        'team_status.reorder': { team_id: w.web.id, category: 'todo', ids: [w.statusId] },
        'team_member.add': { team_id: w.web.id, user_id: w.ben },
        'team_member.remove': { team_id: w.web.id, user_id: w.omar },
        'project.create': { ...project, access: 'public' },
        'project.rename': { project_id: w.secret.id, name: 'Renamed' },
        'project.set_access': { project_id: w.secret.id, access: 'public' },
        'project.archive': { project_id: w.secret.id },
        'project.unarchive': { project_id: w.secret.id },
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
