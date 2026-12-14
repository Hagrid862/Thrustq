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
import { and, asc, eq, or } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, activityEventRef, change, issueRelation, workspaceCounter } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createProject } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `issue_relation.add` and `issue_relation.remove` (#424, P15) through the real endpoint: one row for a pair and a
// type, `related` stored once, the checks and their order, Activity on both issues, who receives the row, and what a
// move of either issue does to it.

let counter = 0;
const uuid7 = () => `0193f900-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

type Changes = Extract<PullResponse, { type: 'changes' }>;

describe.runIf(hasTestDatabase)('issue_relation', () => {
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
  const projectMember = () => fixture.viewers.projectMember.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const outsider = () => fixture.viewers.outsider.actor.userId;
  const publicProject = () => fixture.public.project;
  const privateProject = () => fixture.private.project;

  const push = async (userId: string, mutations: MutationEnvelope[], inWorkspace = workspaceId()) => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: inWorkspace, client_id: uuid7(), mutations });
    return response;
  };
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const response = await push(userId, [{ mutation_id: uuid7(), name, args }]);
    expect(response.status).toBe(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  type Type = 'blocks' | 'related' | 'duplicate_of';
  const add = (userId: string, issueId: string, relatedId: string, type: Type = 'blocks') =>
    run(userId, 'issue_relation.add', { issue_id: issueId, related_issue_id: relatedId, type });
  const remove = (userId: string, issueId: string, relatedId: string, type: Type = 'blocks') =>
    run(userId, 'issue_relation.remove', { issue_id: issueId, related_issue_id: relatedId, type });
  const move = (userId: string, issueId: string, projectId: string) =>
    run(userId, 'issue.move', { issue_id: issueId, project_id: projectId });

  const publicIssue = () => createIssue(database.db, { projectId: publicProject().id });
  const privateIssue = () => createIssue(database.db, { projectId: privateProject().id });
  const archivedIssue = async () =>
    createIssue(database.db, {
      projectId: (await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() })).id,
    });

  const relationsOf = (issueId: string) =>
    database.db
      .select()
      .from(issueRelation)
      .where(or(eq(issueRelation.issueId, issueId), eq(issueRelation.relatedIssueId, issueId)))
      .orderBy(asc(issueRelation.createdAt));
  const eventsOf = (issueId: string, kind: 'relation_added' | 'relation_removed') =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, kind)))
      .orderBy(asc(activityEvent.createdAt));
  const refsOf = (eventId: string) =>
    database.db.select().from(activityEventRef).where(eq(activityEventRef.activityEventId, eventId));
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const lastSeq = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())))[0]
      ?.lastSeq;

  const pull = async (
    userId: string,
    cursor: string | null,
    held = { teams: [] as string[], projects: [] as string[] },
  ) => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), cursor, held });
    expect(response.status).toBe(200);
    const parsed = pullResponseSchema.parse(response.body);
    if (parsed.type !== 'changes') throw new Error('expected changes');
    return parsed as Changes;
  };
  const relationRows = (answer: Changes) =>
    answer.changes.flatMap((entry) => (entry.entity === 'issue_relation' ? [entry] : []));

  describe('issue_relation.add', () => {
    it('writes the row for the direction given, one entry on each issue, and the changes of all of it', async () => {
      const a = await publicIssue();
      const b = await publicIssue();

      expect(await add(teamMember(), a.id, b.id, 'blocks')).toEqual(expect.objectContaining({ status: 'applied' }));
      const [relation, ...others] = await relationsOf(a.id);
      expect(others).toEqual([]);
      expect(relation).toMatchObject({
        issueId: a.id,
        relatedIssueId: b.id,
        type: 'blocks',
        createdBy: teamMember(),
        workspaceId: workspaceId(),
      });
      const [onA] = await eventsOf(a.id, 'relation_added');
      const [onB] = await eventsOf(b.id, 'relation_added');
      // Each issue reads the relation from its own side; neither entry names the other issue.
      expect(onA).toMatchObject({ actorId: teamMember(), data: { type: 'blocks' } });
      expect(onB).toMatchObject({ actorId: teamMember(), data: { type: 'blocked_by' } });
      expect(await refsOf(onA?.id ?? '')).toMatchObject([{ side: 'other', projectId: b.projectId, number: b.number }]);
      expect(await refsOf(onB?.id ?? '')).toMatchObject([{ side: 'other', projectId: a.projectId, number: a.number }]);
      for (const id of [relation?.id, onA?.id, onB?.id])
        expect((await changesOf(id ?? '')).map((c) => c.op)).toEqual(['upsert']);
      // The relation row is in the issue's project, with the other issue's project as the reference (same here).
      expect(await changesOf(relation?.id ?? '')).toMatchObject([{ projectId: a.projectId, refProjectId: null }]);
    });

    it('stores `related` once: A related B and B related A are one row, in id order', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      const [low, high] = a.id < b.id ? [a, b] : [b, a];

      expect(await add(owner(), high.id, low.id, 'related')).toMatchObject({ status: 'applied' });
      expect(await add(owner(), low.id, high.id, 'related')).toMatchObject({ status: 'applied', result: {} });
      const rows = await relationsOf(a.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ issueId: low.id, relatedIssueId: high.id, type: 'related' });
      // Both sides read "related", and the second add wrote nothing.
      expect(await eventsOf(low.id, 'relation_added')).toHaveLength(1);
      expect(await eventsOf(high.id, 'relation_added')).toMatchObject([{ data: { type: 'related' } }]);
    });

    it('keeps the direction of blocks and duplicate_of: both directions are different rows', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      await add(owner(), a.id, b.id, 'duplicate_of');
      await add(owner(), b.id, a.id, 'duplicate_of');
      await add(owner(), a.id, b.id, 'blocks');
      const rows = await relationsOf(a.id);
      expect(rows.map((row) => [row.issueId === a.id ? 'a' : 'b', row.type]).sort()).toEqual([
        ['a', 'blocks'],
        ['a', 'duplicate_of'],
        ['b', 'duplicate_of'],
      ]);
      expect(await eventsOf(b.id, 'relation_added')).toMatchObject([
        { data: { type: 'duplicated_by' } },
        { data: { type: 'duplicate_of' } },
        { data: { type: 'blocked_by' } },
      ]);
    });

    it('is a no-op for a relation that exists: no entry, no change, whoever sends it', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      await add(owner(), a.id, b.id, 'blocks');
      const seq = await lastSeq();

      expect(await add(teamMember(), a.id, b.id, 'blocks')).toMatchObject({ status: 'applied', result: {} });
      expect(await relationsOf(a.id)).toHaveLength(1);
      expect(await eventsOf(a.id, 'relation_added')).toHaveLength(1);
      expect(await lastSeq()).toBe(seq);
    });

    it('lets two people add the same relation at once: one row, one entry on each issue', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      const results = await Promise.all([
        add(owner(), a.id, b.id, 'blocks'),
        add(teamMember(), a.id, b.id, 'blocks'),
        add(owner(), b.id, a.id, 'blocks'),
      ]);
      for (const result of results) expect(result).toMatchObject({ status: 'applied' });
      // `b blocks a` is a different row from `a blocks b`.
      expect(await relationsOf(a.id)).toHaveLength(2);
      expect(await eventsOf(a.id, 'relation_added')).toHaveLength(2);
    });

    it('relates issues of different projects when the person sees both, and a pull gives it to who sees both', async () => {
      const open = await publicIssue();
      const secret = await privateIssue();
      const before = await pull(projectMember(), null);

      expect(await add(projectMember(), open.id, secret.id, 'blocks')).toMatchObject({ status: 'applied' });
      const [relation] = await relationsOf(open.id);
      expect(await changesOf(relation?.id ?? '')).toMatchObject([
        { projectId: open.projectId, refProjectId: secret.projectId },
      ]);
      const seen = await pull(projectMember(), before.cursor, {
        teams: before.bootstrap.teams,
        projects: before.bootstrap.projects,
      });
      expect(relationRows(seen).map((entry) => entry.id)).toEqual([relation?.id]);
    });

    describe('rejections and permissions', () => {
      it('refuses an issue related to itself: validation_failed, nothing written', async () => {
        const a = await publicIssue();
        const seq = await lastSeq();
        expect(await add(owner(), a.id, a.id)).toMatchObject({ status: 'rejected', code: 'validation_failed' });
        expect(await relationsOf(a.id)).toHaveLength(0);
        expect(await lastSeq()).toBe(seq);
      });

      it('answers not_found for an issue the person cannot see, on either side, and writes nothing', async () => {
        const open = await publicIssue();
        const secret = await privateIssue();
        const seq = await lastSeq();
        // A person who sees only one side.
        expect(await add(teamMember(), open.id, secret.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(await add(teamMember(), secret.id, open.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(await remove(teamMember(), open.id, secret.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
        // The same answer for an issue that does not exist, and for one in another workspace.
        expect(await add(owner(), open.id, uuid7())).toMatchObject({ status: 'rejected', code: 'not_found' });
        const foreign = await createIssue(database.db, {});
        expect(await add(owner(), open.id, foreign.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
        // Someone with no access at all.
        expect(
          await add(nonMember(), open.id, open.id === secret.id ? open.id : (await publicIssue()).id),
        ).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(await relationsOf(open.id)).toHaveLength(0);
        expect(await lastSeq()).toBe(seq);
      });

      it('answers not_found to a person of another workspace', async () => {
        const a = await publicIssue();
        const b = await publicIssue();
        const response = await push(outsider(), [
          {
            mutation_id: uuid7(),
            name: 'issue_relation.add',
            args: { issue_id: a.id, related_issue_id: b.id, type: 'blocks' },
          },
        ]);
        expect(response.status).toBe(404);
        expect(await relationsOf(a.id)).toHaveLength(0);
      });

      it('answers archived when either issue is in an archived project, for add and for remove', async () => {
        const open = await publicIssue();
        const frozen = await archivedIssue();
        const seq = await lastSeq();
        expect(await add(owner(), open.id, frozen.id)).toMatchObject({ status: 'rejected', code: 'archived' });
        expect(await add(owner(), frozen.id, open.id)).toMatchObject({ status: 'rejected', code: 'archived' });
        expect(await remove(owner(), frozen.id, open.id)).toMatchObject({ status: 'rejected', code: 'archived' });
        expect(await lastSeq()).toBe(seq);
      });

      it('refuses an unknown type or an extra key as validation_failed', async () => {
        const a = await publicIssue();
        const b = await publicIssue();
        expect(
          await run(owner(), 'issue_relation.add', { issue_id: a.id, related_issue_id: b.id, type: 'parent' }),
        ).toMatchObject({ status: 'rejected', code: 'validation_failed' });
        expect(
          await run(owner(), 'issue_relation.add', {
            issue_id: a.id,
            related_issue_id: b.id,
            type: 'blocks',
            id: uuid7(),
          }),
        ).toMatchObject({ status: 'rejected', code: 'validation_failed' });
      });
    });
  });

  describe('issue_relation.remove', () => {
    it('deletes the row, writes one entry on each issue and a delete change', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      await add(owner(), a.id, b.id, 'duplicate_of');
      const [relation] = await relationsOf(a.id);

      expect(await remove(teamMember(), a.id, b.id, 'duplicate_of')).toMatchObject({ status: 'applied', result: {} });
      expect(await relationsOf(a.id)).toHaveLength(0);
      expect(await eventsOf(a.id, 'relation_removed')).toMatchObject([
        { actorId: teamMember(), data: { type: 'duplicate_of' } },
      ]);
      expect(await eventsOf(b.id, 'relation_removed')).toMatchObject([{ data: { type: 'duplicated_by' } }]);
      expect((await changesOf(relation?.id ?? '')).map((row) => row.op)).toEqual(['upsert', 'delete']);
    });

    it('takes either order for a related pair', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      await add(owner(), a.id, b.id, 'related');
      expect(await remove(owner(), b.id, a.id, 'related')).toMatchObject({ status: 'applied' });
      expect(await relationsOf(a.id)).toHaveLength(0);
    });

    it('is a no-op for a relation that is not there, or one of another direction', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      await add(owner(), a.id, b.id, 'blocks');
      const seq = await lastSeq();
      expect(await remove(owner(), b.id, a.id, 'blocks')).toMatchObject({ status: 'applied', result: {} });
      expect(await remove(owner(), a.id, b.id, 'duplicate_of')).toMatchObject({ status: 'applied', result: {} });
      expect(await relationsOf(a.id)).toHaveLength(1);
      expect(await lastSeq()).toBe(seq);
      // Twice in a row: the second is a no-op too.
      expect(await remove(owner(), a.id, b.id, 'blocks')).toMatchObject({ status: 'applied' });
      const afterFirst = await lastSeq();
      expect(await remove(owner(), a.id, b.id, 'blocks')).toMatchObject({ status: 'applied', result: {} });
      expect(await lastSeq()).toBe(afterFirst);
    });

    it('can be added again after it was removed: a new row, a new entry', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      await add(owner(), a.id, b.id);
      await remove(owner(), a.id, b.id);
      expect(await add(owner(), a.id, b.id)).toMatchObject({ status: 'applied' });
      expect(await relationsOf(a.id)).toHaveLength(1);
      expect(await eventsOf(a.id, 'relation_added')).toHaveLength(2);
      expect(await eventsOf(a.id, 'relation_removed')).toHaveLength(1);
    });
  });

  describe('races', () => {
    it('add A→B with add B→A, and a related pair named both ways at once, finish without an error', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      const results = await Promise.all([
        add(owner(), a.id, b.id, 'blocks'),
        add(owner(), b.id, a.id, 'blocks'),
        add(owner(), a.id, b.id, 'related'),
        add(owner(), b.id, a.id, 'related'),
      ]);
      for (const result of results) expect(result).toMatchObject({ status: 'applied' });
      expect(await relationsOf(a.id)).toHaveLength(3);
    });

    it('add with a move of one end, and remove with a move, finish without an error and keep the row consistent', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      const c = await publicIssue();
      await add(owner(), a.id, c.id, 'related');
      const results = await Promise.all([
        add(owner(), a.id, b.id, 'blocks'),
        move(owner(), b.id, privateProject().id),
        remove(owner(), a.id, c.id, 'related'),
        move(owner(), c.id, privateProject().id),
      ]);
      for (const result of results) expect(result).toMatchObject({ status: 'applied' });
      const rows = await relationsOf(a.id);
      expect(rows.map((row) => row.type)).toEqual(['blocks']);
      // The row's last change names the projects the issues are in now.
      const [row] = rows;
      expect((await changesOf(row?.id ?? '')).at(-1)).toMatchObject({
        op: 'upsert',
        projectId: publicProject().id,
        refProjectId: privateProject().id,
      });
    });
  });

  describe('who receives the row, and what a move does', () => {
    it('gives the row to people who see both issues and to nobody else: a first sync and a purge', async () => {
      const open = await publicIssue();
      const secret = await privateIssue();
      await add(projectMember(), open.id, secret.id, 'blocks');
      const [relation] = await relationsOf(open.id);
      const id = relation?.id ?? '';

      const ids = async (userId: string) => relationRows(await pull(userId, null)).map((entry) => entry.id);
      expect(await ids(owner())).toContain(id);
      expect(await ids(projectMember())).toContain(id);
      expect(await ids(teamMember())).not.toContain(id);
      expect(await ids(nonMember())).not.toContain(id);
    });

    it('keeps the relation when an issue moves: the row is written again with the new scope, and the ids stay', async () => {
      const a = await publicIssue();
      const b = await publicIssue();
      await add(owner(), a.id, b.id, 'blocks');
      const [relation] = await relationsOf(a.id);
      const teamBefore = await pull(teamMember(), null);

      // Into the private project: the team member sees `b` only, so the relation leaves their copy.
      expect(await move(owner(), a.id, privateProject().id)).toMatchObject({ status: 'applied' });
      const [after] = await relationsOf(a.id);
      expect(after).toMatchObject({ id: relation?.id, issueId: a.id, relatedIssueId: b.id, type: 'blocks' });
      expect(await changesOf(relation?.id ?? '')).toMatchObject([
        { op: 'upsert', projectId: publicProject().id, refProjectId: null },
        { op: 'upsert', projectId: privateProject().id, refProjectId: publicProject().id },
      ]);
      const forTeam = await pull(teamMember(), teamBefore.cursor, {
        teams: teamBefore.bootstrap.teams,
        projects: teamBefore.bootstrap.projects,
      });
      // The move's `delete` of the issue takes its relations along on the client (either end), so the row needs none.
      expect(forTeam.changes).toContainEqual({ entity: 'issue', id: a.id, op: 'delete' });
      expect(relationRows(forTeam)).toEqual([]);
      const forProjectMember = await pull(projectMember(), null);
      expect(relationRows(forProjectMember).map((entry) => entry.id)).toContain(relation?.id);

      // And back, then the other issue moves: still one row, still the same id.
      expect(await move(owner(), a.id, publicProject().id)).toMatchObject({ status: 'applied' });
      expect(await move(owner(), b.id, privateProject().id)).toMatchObject({ status: 'applied' });
      expect(await relationsOf(a.id)).toMatchObject([{ id: relation?.id }]);
      expect((await changesOf(relation?.id ?? '')).at(-1)).toMatchObject({
        op: 'upsert',
        projectId: publicProject().id,
        refProjectId: privateProject().id,
      });
    });
  });
});
