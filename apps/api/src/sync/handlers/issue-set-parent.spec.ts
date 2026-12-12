import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  type PullResponse,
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
import { activityEvent, change, issue, workspaceCounter } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createProject } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `issue.set_parent` (#202) through the real endpoint: the rule (same project, one level, so no cycle either), the
// order of the checks, what is written and what is not, the permission and leak cases, the F14 rule when a parent or
// a sub-issue is moved (with #113), and the races with the other changes that touch the same rows.

let counter = 0;
const uuid7 = () => `0193f800-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

type Changes = Extract<PullResponse, { type: 'changes' }>;

describe.runIf(hasTestDatabase)('issue.set_parent', () => {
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
  /** In the team, not in the private project: sees the public project only. */
  const teamMember = () => fixture.viewers.teamMember.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const publicProject = () => fixture.public.project;
  const privateProject = () => fixture.private.project;

  /** Pushes one mutation, from a client of its own, and returns its result. */
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations: [mutation] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  const setParent = (userId: string, issueId: string, parentId: string | null) =>
    run(userId, 'issue.set_parent', { issue_id: issueId, parent_id: parentId });
  const move = (userId: string, issueId: string, projectId: string) =>
    run(userId, 'issue.move', { issue_id: issueId, project_id: projectId });
  const create = (userId: string, args: Record<string, unknown>) => run(userId, 'issue.create', args);

  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const parentOf = async (id: string) => (await issueRow(id))?.parentId;
  const eventsOf = (issueId: string, kind: typeof activityEvent.$inferSelect.kind) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, kind)))
      .orderBy(asc(activityEvent.createdAt));
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const lastSeq = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())))[0]
      ?.lastSeq;
  const publicIssue = (overrides: Parameters<typeof createIssue>[1] = {}) =>
    createIssue(database.db, { projectId: publicProject().id, ...overrides });
  const privateIssue = () => createIssue(database.db, { projectId: privateProject().id });
  const archivedIssue = async () =>
    createIssue(database.db, {
      projectId: (await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() })).id,
    });

  /** Nothing was written for the issue by a rejected or no-op mutation. */
  const expectUntouched = async (issueId: string, parentId: string | null, seq: number | undefined) => {
    expect(await parentOf(issueId)).toBe(parentId);
    expect(await eventsOf(issueId, 'parent_changed')).toHaveLength(0);
    expect(await lastSeq()).toBe(seq);
  };

  /** The one-level rule as the database holds it: no issue has a parent that has a parent. */
  const expectOneLevel = async () => {
    const { rows } = await database.db.execute(
      sql`select child.id from issue child join issue parent on parent.id = child.parent_id where parent.parent_id is not null`,
    );
    expect(rows).toEqual([]);
  };

  /** As in `issue-move.spec.ts`: holds the rows `lock` takes while the pushes start one by one, each waiting. */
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
  /** The change counter: the first push stops after its writes, just before its commit, holding its row locks. */
  const holdCounter = (tx: Transaction) =>
    tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())).for('update');

  describe('setting, changing and clearing the parent', () => {
    it('makes the issue a sub-issue: the row, one parent_changed entry, and a change for the issue and the entry only', async () => {
      const parent = await publicIssue();
      const child = await publicIssue();
      const parentChanges = (await changesOf(parent.id)).length;

      expect(await setParent(teamMember(), child.id, parent.id)).toEqual(
        expect.objectContaining({ status: 'applied' }),
      );
      expect(await parentOf(child.id)).toBe(parent.id);
      const [event] = await eventsOf(child.id, 'parent_changed');
      expect(event).toMatchObject({ actorId: teamMember(), data: { from: null, to: parent.id } });
      expect((await changesOf(child.id)).map((row) => row.op)).toEqual(['upsert']);
      expect(await changesOf(event?.id ?? '')).toHaveLength(1);
      // The parent's row doesn't hold its sub-issues: it is not written, and has no entry of its own.
      expect(await changesOf(parent.id)).toHaveLength(parentChanges);
      expect(await eventsOf(parent.id, 'parent_changed')).toHaveLength(0);
    });

    it('moves a sub-issue to another parent, then clears it with null, each with its own entry', async () => {
      const first = await publicIssue();
      const second = await publicIssue();
      const child = await publicIssue({ parentId: first.id });

      expect(await setParent(owner(), child.id, second.id)).toMatchObject({ status: 'applied' });
      expect(await parentOf(child.id)).toBe(second.id);
      expect(await setParent(owner(), child.id, null)).toMatchObject({ status: 'applied', result: {} });
      expect(await parentOf(child.id)).toBeNull();
      expect((await eventsOf(child.id, 'parent_changed')).map((event) => event.data)).toEqual([
        { from: first.id, to: second.id },
        { from: second.id, to: null },
      ]);
    });

    it('is a no-op for the parent the issue has, and for null on a top-level issue: no entry, no change', async () => {
      const parent = await publicIssue();
      const child = await publicIssue({ parentId: parent.id });
      const top = await publicIssue();
      const seq = await lastSeq();

      expect(await setParent(owner(), child.id, parent.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await setParent(owner(), top.id, null)).toMatchObject({ status: 'applied', result: {} });
      await expectUntouched(child.id, parent.id, seq);
      await expectUntouched(top.id, null, seq);
    });

    it('lets two people changing the parent of one issue both win, in arrival order, both in Activity', async () => {
      const first = await publicIssue();
      const second = await publicIssue();
      const child = await publicIssue();

      expect(await setParent(owner(), child.id, first.id)).toMatchObject({ status: 'applied' });
      expect(await setParent(teamMember(), child.id, second.id)).toMatchObject({ status: 'applied' });
      expect(await parentOf(child.id)).toBe(second.id);
      expect((await eventsOf(child.id, 'parent_changed')).map((event) => [event.actorId, event.data])).toEqual([
        [owner(), { from: null, to: first.id }],
        [teamMember(), { from: first.id, to: second.id }],
      ]);
    });

    it('arrives in the next pull as the issue row with its parent, and its entry', async () => {
      const parent = await publicIssue();
      const child = await publicIssue();
      const pull = async (cursor: string | null, held: { teams: string[]; projects: string[] }) => {
        const response = await request(app.getHttpServer())
          .post('/api/sync/pull')
          .set(TEST_USER_HEADER, teamMember())
          .send({ protocol_version: 1, workspace_id: workspaceId(), cursor, held });
        expect(response.status, JSON.stringify(response.body)).toBe(200);
        const answer = pullResponseSchema.parse(response.body);
        if (answer.type !== 'changes') throw new Error(`expected changes, got ${JSON.stringify(answer)}`);
        return answer as Changes;
      };
      const first = await pull(null, { teams: [], projects: [] });
      const held = { teams: first.bootstrap.teams, projects: first.bootstrap.projects };

      await setParent(teamMember(), child.id, parent.id);
      const next = await pull(first.cursor, held);
      expect(next.changes).toContainEqual(
        expect.objectContaining({
          entity: 'issue',
          op: 'upsert',
          id: child.id,
          row: expect.objectContaining({ parent_id: parent.id }),
        }),
      );
      expect(next.changes.some((entry) => entry.entity === 'activity_event' && entry.op === 'upsert')).toBe(true);
    });
  });

  describe('invalid_parent: another project, itself, a cycle, a second level', () => {
    it('rejects a parent in another project the person can see, and writes nothing', async () => {
      const other = await createProject(database.db, { teamId: fixture.team.id });
      const elsewhere = await createIssue(database.db, { projectId: other.id });
      const child = await publicIssue();
      const seq = await lastSeq();

      expect(await setParent(owner(), child.id, elsewhere.id)).toMatchObject({
        status: 'rejected',
        code: 'invalid_parent',
      });
      await expectUntouched(child.id, null, seq);
    });

    it('rejects an issue as its own parent', async () => {
      const target = await publicIssue();
      const seq = await lastSeq();
      expect(await setParent(owner(), target.id, target.id)).toMatchObject({
        status: 'rejected',
        code: 'invalid_parent',
      });
      await expectUntouched(target.id, null, seq);
    });

    it('rejects a cycle: the parent of an issue cannot be put under it', async () => {
      const top = await publicIssue();
      const child = await publicIssue({ parentId: top.id });
      const seq = await lastSeq();

      // Under its own sub-issue: the issue has sub-issues, and the parent has a parent.
      expect(await setParent(owner(), top.id, child.id)).toMatchObject({ status: 'rejected', code: 'invalid_parent' });
      await expectUntouched(top.id, null, seq);
      expect(await parentOf(child.id)).toBe(top.id);
    });

    it('rejects a second level: a sub-issue as a parent', async () => {
      const top = await publicIssue();
      const child = await publicIssue({ parentId: top.id });
      const grandchild = await publicIssue();
      const seq = await lastSeq();

      expect(await setParent(owner(), grandchild.id, child.id)).toMatchObject({
        status: 'rejected',
        code: 'invalid_parent',
      });
      await expectUntouched(grandchild.id, null, seq);
    });

    it('rejects an issue that has sub-issues becoming one', async () => {
      const top = await publicIssue();
      await publicIssue({ parentId: top.id });
      const other = await publicIssue();
      const seq = await lastSeq();

      expect(await setParent(owner(), top.id, other.id)).toMatchObject({ status: 'rejected', code: 'invalid_parent' });
      await expectUntouched(top.id, null, seq);
      // Clearing its sub-issues first makes it possible.
      const [sub] = await database.db.select().from(issue).where(eq(issue.parentId, top.id));
      if (!sub) throw new Error('the sub-issue is missing');
      expect(await setParent(owner(), sub.id, null)).toMatchObject({ status: 'applied' });
      expect(await setParent(owner(), top.id, other.id)).toMatchObject({ status: 'applied' });
    });

    it('rejects a sub-issue moved to a parent that has a parent, and keeps the parent it had', async () => {
      const first = await publicIssue();
      const second = await publicIssue();
      const nested = await publicIssue({ parentId: second.id });
      const child = await publicIssue({ parentId: first.id });

      expect(await setParent(owner(), child.id, nested.id)).toMatchObject({
        status: 'rejected',
        code: 'invalid_parent',
      });
      expect(await parentOf(child.id)).toBe(first.id);
      expect(await eventsOf(child.id, 'parent_changed')).toHaveLength(0);
    });

    it('answers the same to every kind of invalid parent, so the code is all a client has to know', async () => {
      const other = await createProject(database.db, { teamId: fixture.team.id });
      const elsewhere = await createIssue(database.db, { projectId: other.id });
      const top = await publicIssue();
      const nested = await publicIssue({ parentId: top.id });
      const child = await publicIssue();
      const results = await Promise.all([
        setParent(owner(), child.id, elsewhere.id),
        setParent(owner(), child.id, child.id),
        setParent(owner(), child.id, nested.id),
      ]);
      expect(results.map((result) => (result.status === 'rejected' ? result.code : result.status))).toEqual([
        'invalid_parent',
        'invalid_parent',
        'invalid_parent',
      ]);
    });
  });

  describe('permissions and leaks', () => {
    it('is not_found for a parent in a project the person cannot see: not invalid_parent, so it names nothing', async () => {
      const hidden = await privateIssue();
      const child = await publicIssue();
      const missing = uuid7();
      const seq = await lastSeq();

      const hiddenResult = await setParent(teamMember(), child.id, hidden.id);
      const missingResult = await setParent(teamMember(), child.id, missing);
      expect(hiddenResult).toMatchObject({ status: 'rejected', code: 'not_found' });
      // A parent that doesn't exist answers the same, in the same words.
      expect(missingResult).toEqual({ ...hiddenResult, mutation_id: missingResult.mutation_id });
      await expectUntouched(child.id, null, seq);
      // Someone who sees both projects gets the reason.
      expect(await setParent(owner(), child.id, hidden.id)).toMatchObject({
        status: 'rejected',
        code: 'invalid_parent',
      });
    });

    it('is not_found for an issue the person cannot see, with a parent they can or cannot', async () => {
      const hiddenChild = await privateIssue();
      const hiddenParent = await privateIssue();
      const visible = await publicIssue();
      const seq = await lastSeq();

      expect(await setParent(teamMember(), hiddenChild.id, hiddenParent.id)).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect(await setParent(teamMember(), hiddenChild.id, visible.id)).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect(await setParent(teamMember(), hiddenChild.id, null)).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      await expectUntouched(hiddenChild.id, null, seq);
    });

    it('is not_found for an issue or a parent of another workspace, and for someone who sees neither project', async () => {
      const foreign = await createIssue(database.db);
      const child = await publicIssue();
      const seq = await lastSeq();

      expect(await setParent(owner(), child.id, foreign.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await setParent(owner(), foreign.id, null)).toMatchObject({ status: 'rejected', code: 'not_found' });
      // No team, no project: the person is a member of the workspace and sees nothing in it.
      const parent = await publicIssue();
      expect(await setParent(nonMember(), child.id, parent.id)).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      await expectUntouched(child.id, null, seq);
    });

    it('lets any member who sees the project set a parent, not only an owner', async () => {
      const parent = await publicIssue();
      const child = await publicIssue();
      expect(await setParent(teamMember(), child.id, parent.id)).toMatchObject({ status: 'applied' });
    });

    it('is archived in an archived project, before invalid_parent, and does nothing there', async () => {
      const frozen = await archivedIssue();
      const seq = await lastSeq();
      // A parent that would be invalid anyway: step 5 comes first.
      expect(await setParent(owner(), frozen.id, frozen.id)).toMatchObject({ status: 'rejected', code: 'archived' });
      expect(await setParent(owner(), frozen.id, null)).toMatchObject({ status: 'rejected', code: 'archived' });
      await expectUntouched(frozen.id, null, seq);
    });

    it('is not_found before archived: a parent the person cannot see is the first answer', async () => {
      const frozen = await archivedIssue();
      expect(await setParent(teamMember(), frozen.id, uuid7())).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
    });

    it('rejects arguments that do not match the schema before it looks at anything', async () => {
      const child = await publicIssue();
      expect(await run(owner(), 'issue.set_parent', { issue_id: child.id })).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
      expect(await run(owner(), 'issue.set_parent', { issue_id: child.id, parent_id: 'WEB-1' })).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
    });
  });

  describe('a sub-issue when its parent or itself is moved (F14, with #113)', () => {
    it('can no longer be put under a parent that moved away, and can follow it into the new project', async () => {
      const parent = await publicIssue();
      const child = await publicIssue({ parentId: parent.id });
      expect(await move(owner(), parent.id, privateProject().id)).toMatchObject({ status: 'applied' });

      // The move cleared the sub-issue's parent: it stays where it is, as a top-level issue.
      expect(await issueRow(child.id)).toMatchObject({ parentId: null, projectId: publicProject().id });
      expect(await setParent(owner(), child.id, parent.id)).toMatchObject({
        status: 'rejected',
        code: 'invalid_parent',
      });

      // Moved after it, it is in the same project again and can be put back.
      expect(await move(owner(), child.id, privateProject().id)).toMatchObject({ status: 'applied' });
      expect(await setParent(owner(), child.id, parent.id)).toMatchObject({ status: 'applied' });
      expect(await parentOf(child.id)).toBe(parent.id);
      await expectOneLevel();
    });

    it('can no longer be put back under its parent after it moved away, and loses it with an entry', async () => {
      const parent = await publicIssue();
      const child = await publicIssue({ parentId: parent.id });
      expect(await move(owner(), child.id, privateProject().id)).toMatchObject({ status: 'applied' });

      expect(await issueRow(child.id)).toMatchObject({ parentId: null, projectId: privateProject().id });
      expect((await eventsOf(child.id, 'parent_changed')).map((event) => event.data)).toEqual([
        { from: parent.id, to: null },
      ]);
      expect(await setParent(owner(), child.id, parent.id)).toMatchObject({
        status: 'rejected',
        code: 'invalid_parent',
      });
      expect(await parentOf(child.id)).toBeNull();
    });

    it('lets a parent that lost its sub-issues in a move become a sub-issue itself', async () => {
      const top = await publicIssue();
      const other = await publicIssue();
      await publicIssue({ parentId: top.id });
      expect(await setParent(owner(), top.id, other.id)).toMatchObject({ status: 'rejected', code: 'invalid_parent' });

      // Moving the parent out and back clears its sub-issues' parent: it has none now.
      expect(await move(owner(), top.id, privateProject().id)).toMatchObject({ status: 'applied' });
      expect(await move(owner(), top.id, publicProject().id)).toMatchObject({ status: 'applied' });
      expect(await setParent(owner(), top.id, other.id)).toMatchObject({ status: 'applied' });
      await expectOneLevel();
    });

    it('keeps the parent of the issue that moved out of a project and back: it lost it, a new one is set explicitly', async () => {
      const parent = await publicIssue();
      const child = await publicIssue({ parentId: parent.id });
      await move(owner(), child.id, privateProject().id);
      await move(owner(), child.id, publicProject().id);
      expect(await parentOf(child.id)).toBeNull();
      expect(await setParent(owner(), child.id, parent.id)).toMatchObject({ status: 'applied' });
    });
  });

  describe('races', () => {
    // Forced, not left to timing: the change counter is held, so the first push stops just before its commit with its
    // row locks held, and the second one waits for them.

    it('puts two issues under each other once: the second finds the first and is rejected, in both orders', async () => {
      for (const [first, second] of [
        [0, 1],
        [1, 0],
      ] as const) {
        const pair = [await publicIssue(), await publicIssue()] as const;
        const under = (index: 0 | 1) => () => setParent(owner(), pair[index].id, pair[index === 0 ? 1 : 0].id);
        const results = await whileLocked(holdCounter, under(first), under(second));
        expect(results.map((result) => result.status)).toEqual(['applied', 'rejected']);
        expect(results[1]).toMatchObject({ code: 'invalid_parent' });
        expect(await parentOf(pair[first].id)).toBe(pair[second].id);
        expect(await parentOf(pair[second].id)).toBeNull();
        await expectOneLevel();
      }
    });

    it('does not build a second level: a sub-issue under an issue while that issue goes under another', async () => {
      // `leaf` under `middle`, and `middle` under `top`, whichever comes first: the second would be a second level.
      for (const leafFirst of [true, false]) {
        const [top, middle, leaf] = [await publicIssue(), await publicIssue(), await publicIssue()] as const;
        const leafUnderMiddle = () => setParent(owner(), leaf.id, middle.id);
        const middleUnderTop = () => setParent(owner(), middle.id, top.id);
        const results = await whileLocked(
          holdCounter,
          ...(leafFirst ? [leafUnderMiddle, middleUnderTop] : [middleUnderTop, leafUnderMiddle]),
        );
        expect(results.map((result) => result.status)).toEqual(['applied', 'rejected']);
        expect(results[1]).toMatchObject({ code: 'invalid_parent' });
        await expectOneLevel();
        expect(await parentOf(leaf.id)).toBe(leafFirst ? middle.id : null);
        expect(await parentOf(middle.id)).toBe(leafFirst ? null : top.id);
      }
    });

    it('does not build a second level through issue.create under an issue that goes under another', async () => {
      for (const createFirst of [true, false]) {
        const [top, middle] = [await publicIssue(), await publicIssue()] as const;
        const id = uuid7();
        const createUnderMiddle = () =>
          create(owner(), { id, project_id: publicProject().id, title: 'Sub-issue', parent_id: middle.id });
        const middleUnderTop = () => setParent(owner(), middle.id, top.id);
        const results = await whileLocked(
          holdCounter,
          ...(createFirst ? [createUnderMiddle, middleUnderTop] : [middleUnderTop, createUnderMiddle]),
        );
        expect(results.map((result) => result.status)).toEqual(['applied', 'rejected']);
        expect(results[1]).toMatchObject({ code: 'invalid_parent' });
        await expectOneLevel();
      }
    });

    it('does not put an issue under a parent that moved away meanwhile: the move first, then the parent (never a foreign key error)', async () => {
      const parent = await publicIssue();
      const child = await publicIssue();
      const results = await whileLocked(
        holdCounter,
        () => move(owner(), parent.id, privateProject().id),
        () => setParent(owner(), child.id, parent.id),
      );
      expect(results[0]).toMatchObject({ status: 'applied' });
      expect(results[1]).toMatchObject({ status: 'rejected', code: 'invalid_parent' });
      expect(await parentOf(child.id)).toBeNull();
      expect(await issueRow(parent.id)).toMatchObject({ projectId: privateProject().id });
    });

    it('lets the parent move away right after it took the sub-issue: the move clears it again', async () => {
      const parent = await publicIssue();
      const child = await publicIssue();
      const results = await whileLocked(
        holdCounter,
        () => setParent(owner(), child.id, parent.id),
        () => move(owner(), parent.id, privateProject().id),
      );
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await issueRow(child.id)).toMatchObject({ parentId: null, projectId: publicProject().id });
      expect((await eventsOf(child.id, 'parent_changed')).map((event) => event.data)).toEqual([
        { from: null, to: parent.id },
        { from: parent.id, to: null },
      ]);
      await expectOneLevel();
    });

    it('does not keep a parent for an issue that moved away meanwhile: the move first, then the parent', async () => {
      const parent = await publicIssue();
      const child = await publicIssue();
      const results = await whileLocked(
        holdCounter,
        () => move(owner(), child.id, privateProject().id),
        () => setParent(owner(), child.id, parent.id),
      );
      expect(results[0]).toMatchObject({ status: 'applied' });
      expect(results[1]).toMatchObject({ status: 'rejected', code: 'invalid_parent' });
      expect(await issueRow(child.id)).toMatchObject({ parentId: null, projectId: privateProject().id });
    });

    it('lets two sub-issues join one parent at once', async () => {
      const parent = await publicIssue();
      const children = [await publicIssue(), await publicIssue(), await publicIssue()];
      const results = await Promise.all(children.map((child) => setParent(owner(), child.id, parent.id)));
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied', 'applied']);
      for (const child of children) expect(await parentOf(child.id)).toBe(parent.id);
    });

    it('settles many concurrent changes among a few issues without a deadlock, a second level or a cycle', async () => {
      const issues = await Promise.all([1, 2, 3, 4].map(() => publicIssue()));
      const pairs = issues.flatMap((a) => issues.map((b) => [a, b] as const));
      const results = await Promise.all(
        pairs.map(([child, parent], index) =>
          index % 5 === 0 ? setParent(owner(), child.id, null) : setParent(owner(), child.id, parent.id),
        ),
      );
      for (const result of results) {
        expect(result.status === 'applied' || (result.status === 'rejected' && result.code === 'invalid_parent')).toBe(
          true,
        );
      }
      await expectOneLevel();
    });
  });
});
