import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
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
  activityEventRef,
  assignmentMarker,
  change,
  issue,
  issueAlias,
  project,
  projectMember,
  workspaceCounter,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createProject, createProjectMember } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// The handlers that the push vectors need (`issue.set_status`, `issue.move`, `project_member.remove`), through the
// real endpoint: their rows, Activity, changes, the D9 unassign rule and each rejection of the order of checks.

let counter = 0;
const uuid7 = () => `0193f200-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('mutation handlers', () => {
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
  const publicProject = () => fixture.public.project;
  const privateProject = () => fixture.private.project;

  /** Pushes one mutation and returns its result. */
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

  /**
   * Holds the rows `lock` takes while it starts the pushes one by one, each after the one before it is waiting for a
   * lock, then releases them. Returns the results in the order of the pushes.
   */
  const whileLocked = async (
    lock: (tx: Transaction) => PromiseLike<unknown>,
    ...pushes: (() => Promise<MutationResultEntry>)[]
  ) => {
    const running: Promise<MutationResultEntry>[] = [];
    await database.db.transaction(async (tx) => {
      await lock(tx);
      for (const push of pushes) {
        running.push(push());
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

  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const eventsOf = (issueId: string, kind: typeof activityEvent.$inferSelect.kind) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, kind)));
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));

  describe('issue.set_status', () => {
    it('sets the status with its Activity and changes; the same status again is a no-op', async () => {
      const target = await createIssue(database.db, { projectId: publicProject().id, status: 'todo' });
      const set = (status: string) => run(teamMember(), 'issue.set_status', { issue_id: target.id, status });

      expect(await set('done')).toMatchObject({ status: 'applied', result: {} });
      expect((await issueRow(target.id))?.status).toBe('done');
      const [event] = await eventsOf(target.id, 'status_changed');
      expect(event).toMatchObject({ actorId: teamMember(), data: { from: 'todo', to: 'done' } });
      expect((await changesOf(target.id)).map((row) => row.op)).toEqual(['upsert']);
      expect(await changesOf(event?.id ?? '')).toHaveLength(1);

      expect(await set('done')).toMatchObject({ status: 'applied', result: {} });
      expect(await eventsOf(target.id, 'status_changed')).toHaveLength(1);
      expect(await changesOf(target.id)).toHaveLength(1);
    });

    it('is not_found for an issue the person cannot see, and archived in an archived project', async () => {
      const hidden = await createIssue(database.db, { projectId: privateProject().id, status: 'todo' });
      expect(await run(teamMember(), 'issue.set_status', { issue_id: hidden.id, status: 'done' })).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
      const frozen = await createIssue(database.db, { projectId: archived.id, status: 'todo' });
      expect(await run(owner(), 'issue.set_status', { issue_id: frozen.id, status: 'done' })).toMatchObject({
        status: 'rejected',
        code: 'archived',
      });
      expect((await issueRow(hidden.id))?.status).toBe('todo');
      expect((await issueRow(frozen.id))?.status).toBe('todo');
    });
  });

  describe('issue.move', () => {
    it('gives the next number of the target, a new alias, a moved entry with refs, and the move changes', async () => {
      const moving = await createIssue(database.db, { projectId: publicProject().id });
      const [before] = await database.db
        .select({ next: project.nextIssueNumber, updatedAt: project.updatedAt })
        .from(project)
        .where(eq(project.id, privateProject().id));

      const result = await run(owner(), 'issue.move', { issue_id: moving.id, project_id: privateProject().id });
      expect(result).toEqual({ mutation_id: result.mutation_id, status: 'applied', result: { number: before?.next } });

      expect(await issueRow(moving.id)).toMatchObject({ projectId: privateProject().id, number: before?.next });
      const [after] = await database.db
        .select({ next: project.nextIssueNumber, updatedAt: project.updatedAt })
        .from(project)
        .where(eq(project.id, privateProject().id));
      expect(after).toEqual({ next: (before?.next ?? 0) + 1, updatedAt: before?.updatedAt });
      const aliases = await database.db.select().from(issueAlias).where(eq(issueAlias.issueId, moving.id));
      expect(aliases.map((row) => [row.projectId, row.number]).sort()).toEqual(
        [
          [publicProject().id, moving.number],
          [privateProject().id, before?.next],
        ].sort(),
      );
      const [moved] = await eventsOf(moving.id, 'moved');
      expect(moved).toMatchObject({ actorId: owner(), data: {} });
      const refs = await database.db
        .select()
        .from(activityEventRef)
        .where(eq(activityEventRef.activityEventId, moved?.id ?? ''));
      const bySide = (a: { side: string }, b: { side: string }) => a.side.localeCompare(b.side);
      expect(refs.map(({ side, projectId, number }) => ({ side, projectId, number })).sort(bySide)).toEqual([
        { side: 'from', projectId: publicProject().id, number: moving.number },
        { side: 'to', projectId: privateProject().id, number: before?.next },
      ]);
      // A delete under the old project, then an upsert under the new one (data-model.md, "Sync scopes").
      expect((await changesOf(moving.id)).map(({ op, projectId }) => ({ op, projectId }))).toEqual([
        { op: 'delete', projectId: publicProject().id },
        { op: 'upsert', projectId: privateProject().id },
      ]);
      expect(await changesOf(moved?.id ?? '')).toHaveLength(1);
    });

    it('is not_found into a project the person cannot see, archived into or out of an archived one', async () => {
      const moving = await createIssue(database.db, { projectId: publicProject().id });
      const into = (userId: string, projectId: string) =>
        run(userId, 'issue.move', { issue_id: moving.id, project_id: projectId });
      expect(await into(teamMember(), privateProject().id)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await into(owner(), uuid7())).toMatchObject({ status: 'rejected', code: 'not_found' });
      const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
      expect(await into(owner(), archived.id)).toMatchObject({ status: 'rejected', code: 'archived' });
      const frozen = await createIssue(database.db, { projectId: archived.id });
      expect(await run(owner(), 'issue.move', { issue_id: frozen.id, project_id: publicProject().id })).toMatchObject({
        status: 'rejected',
        code: 'archived',
      });
      expect((await issueRow(moving.id))?.projectId).toBe(publicProject().id);
      expect(await changesOf(moving.id)).toHaveLength(0);
    });

    it('into the project it is in is a no-op that answers its number', async () => {
      const staying = await createIssue(database.db, { projectId: publicProject().id });
      const result = await run(owner(), 'issue.move', { issue_id: staying.id, project_id: publicProject().id });
      expect(result).toMatchObject({ status: 'applied', result: { number: staying.number } });
      expect(await eventsOf(staying.id, 'moved')).toHaveLength(0);
      expect(await changesOf(staying.id)).toHaveLength(0);
    });

    it("clears its parent and its sub-issues' parent, with Activity for the sub-issues", async () => {
      const parent = await createIssue(database.db, { projectId: publicProject().id });
      const child = await createIssue(database.db, { parentId: parent.id });
      const grandparent = await createIssue(database.db, { projectId: publicProject().id });
      const middle = await createIssue(database.db, { projectId: publicProject().id });
      await database.db.update(issue).set({ parentId: grandparent.id }).where(eq(issue.id, middle.id));

      expect(await run(owner(), 'issue.move', { issue_id: parent.id, project_id: privateProject().id })).toMatchObject({
        status: 'applied',
      });
      expect(await issueRow(child.id)).toMatchObject({ parentId: null, projectId: publicProject().id });
      const [event] = await eventsOf(child.id, 'parent_changed');
      expect(event).toMatchObject({ data: { from: parent.id, to: null } });
      expect(await changesOf(child.id)).toHaveLength(1);

      expect(await run(owner(), 'issue.move', { issue_id: middle.id, project_id: privateProject().id })).toMatchObject({
        status: 'applied',
      });
      expect(await issueRow(middle.id)).toMatchObject({ parentId: null, projectId: privateProject().id });
    });

    it('unassigns an assignee who cannot see the target (D9), with lost_access Activity by the mover', async () => {
      const moving = await createIssue(database.db, { projectId: publicProject().id, assigneeId: teamMember() });
      const [marker] = await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, moving.id));
      expect(marker).toBeDefined();

      await run(owner(), 'issue.move', { issue_id: moving.id, project_id: privateProject().id });
      expect((await issueRow(moving.id))?.assigneeId).toBeNull();
      expect(await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, moving.id))).toEqual(
        [],
      );
      const [event] = await eventsOf(moving.id, 'assignee_changed');
      expect(event).toMatchObject({
        actorId: owner(),
        data: { from: teamMember(), to: null, reason: 'lost_access' },
      });
      expect((await changesOf(marker?.id ?? '')).map((row) => row.op)).toEqual(['delete']);
      expect(await changesOf(event?.id ?? '')).toHaveLength(1);
    });

    it('keeps an assignee who can see the target', async () => {
      const member = await createProjectMember(database.db, { projectId: privateProject().id });
      const moving = await createIssue(database.db, { projectId: publicProject().id, assigneeId: member.userId });
      await run(owner(), 'issue.move', { issue_id: moving.id, project_id: privateProject().id });
      expect((await issueRow(moving.id))?.assigneeId).toBe(member.userId);
      expect(await eventsOf(moving.id, 'assignee_changed')).toHaveLength(0);
    });

    it('does not deadlock with two moves in opposite directions at the same time', async () => {
      const projectA = await createProject(database.db, { teamId: fixture.team.id });
      const projectB = await createProject(database.db, { teamId: fixture.team.id });
      const fromA = await createIssue(database.db, { projectId: projectA.id });
      const fromB = await createIssue(database.db, { projectId: projectB.id });
      const childA = await createIssue(database.db, { parentId: fromA.id });
      const childB = await createIssue(database.db, { parentId: fromB.id });

      const results = await whileLocked(
        // The sub-issues: each move stops holding its target and its issue, before it writes the refs to the
        // project it leaves, which is the other move's target.
        (tx) => tx.select().from(issue).where(sql`${issue.id} in (${childA.id}, ${childB.id})`).for('update'),
        () => run(owner(), 'issue.move', { issue_id: fromA.id, project_id: projectB.id }),
        () => run(owner(), 'issue.move', { issue_id: fromB.id, project_id: projectA.id }),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect((await issueRow(fromA.id))?.projectId).toBe(projectB.id);
      expect((await issueRow(fromB.id))?.projectId).toBe(projectA.id);
    });
  });

  describe('project_member.remove', () => {
    const remove = (userId: string, projectId: string, memberId: string) =>
      run(userId, 'project_member.remove', { project_id: projectId, user_id: memberId });
    const memberRow = async (projectId: string, userId: string) =>
      (
        await database.db
          .select()
          .from(projectMember)
          .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId)))
      )[0];

    it('removes the membership with a delete change, and unassigns their issues there (D9)', async () => {
      const member = await createProjectMember(database.db, { projectId: privateProject().id });
      const assigned = await createIssue(database.db, { projectId: privateProject().id, assigneeId: member.userId });

      expect(await remove(owner(), privateProject().id, member.userId)).toMatchObject({
        status: 'applied',
        result: {},
      });
      expect(await memberRow(privateProject().id, member.userId)).toBeUndefined();
      expect((await changesOf(member.id)).map(({ op, projectId }) => ({ op, projectId }))).toEqual([
        { op: 'delete', projectId: privateProject().id },
      ]);
      expect((await issueRow(assigned.id))?.assigneeId).toBeNull();
      const [event] = await eventsOf(assigned.id, 'assignee_changed');
      expect(event).toMatchObject({ actorId: owner(), data: { from: member.userId, to: null, reason: 'lost_access' } });
      expect((await changesOf(assigned.id)).map((row) => row.op)).toEqual(['upsert']);
    });

    // The two races are forced, not left to timing: a row is held, so each push stops at a known point.
    it('does not miss an issue that is moving into the project at the same time (D9)', async () => {
      const member = await createProjectMember(database.db, { projectId: privateProject().id });
      const moving = await createIssue(database.db, { projectId: publicProject().id, assigneeId: member.userId });

      const results = await whileLocked(
        // The change counter: the move stops after its D9 check, before it commits.
        (tx) =>
          tx
            .select()
            .from(workspaceCounter)
            .where(eq(workspaceCounter.workspaceId, fixture.workspace.id))
            .for('update'),
        () => run(owner(), 'issue.move', { issue_id: moving.id, project_id: privateProject().id }),
        () => remove(owner(), privateProject().id, member.userId),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await issueRow(moving.id)).toMatchObject({ projectId: privateProject().id, assigneeId: null });
    });

    it('does not deadlock with an issue that is moving out of the project at the same time', async () => {
      const member = await createProjectMember(database.db, { projectId: privateProject().id });
      const moving = await createIssue(database.db, { projectId: privateProject().id, assigneeId: member.userId });
      const child = await createIssue(database.db, { parentId: moving.id });

      const results = await whileLocked(
        // A sub-issue: the move stops holding its issue, before it writes the ref to the project it leaves.
        (tx) => tx.select().from(issue).where(eq(issue.id, child.id)).for('update'),
        () => run(owner(), 'issue.move', { issue_id: moving.id, project_id: publicProject().id }),
        () => remove(owner(), privateProject().id, member.userId),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect((await issueRow(moving.id))?.projectId).toBe(publicProject().id);
    });

    it('is a no-op for someone who is not a member', async () => {
      const result = await remove(owner(), privateProject().id, teamMember());
      expect(result).toMatchObject({ status: 'applied', result: {} });
    });

    it('checks in order: not_found if hidden, forbidden for a member, membership_invalid on a public project', async () => {
      const member = await createProjectMember(database.db, { projectId: privateProject().id });
      const projectMemberId = fixture.viewers.projectMember.actor.userId;
      expect(await remove(teamMember(), privateProject().id, member.userId)).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect(await remove(projectMemberId, privateProject().id, member.userId)).toMatchObject({
        status: 'rejected',
        code: 'forbidden',
      });
      expect(await remove(owner(), publicProject().id, teamMember())).toMatchObject({
        status: 'rejected',
        code: 'membership_invalid',
      });
      expect(await memberRow(privateProject().id, member.userId)).toBeDefined();
    });
  });
});
