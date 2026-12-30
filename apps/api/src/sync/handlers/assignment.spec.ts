import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  pullResponseSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, assignmentMarker, change, issue } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createProject } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// "Mark as seen" (#196; F16, D24) through the real endpoints: `assignment.mark_seen` and `assignment.mark_all_seen`,
// and the rule around them that the marker is written by an assignment, deleted by an unassignment or a loss of
// access, and reaches only its own person. The cases where a move or a removal deletes the marker are in
// `issue-move.spec.ts`, `mutations.spec.ts`, `project-member.spec.ts`, `project-access.spec.ts` and
// `workspace-member.spec.ts`; the pull of a marker by scope is in `pull-scopes.spec.ts`.

let counter = 0;
const uuid7 = () => `0193f600-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('assignment markers', () => {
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
  const ana = () => fixture.viewers.teamMember.actor.userId;
  const ben = () => fixture.viewers.projectMember.actor.userId;

  /** Pushes mutations as one request and returns their results. */
  const runAll = async (
    userId: string,
    mutations: readonly { name: string; args: Record<string, unknown> }[],
  ): Promise<MutationResultEntry[]> => {
    const envelopes: MutationEnvelope[] = mutations.map((mutation) => ({ mutation_id: uuid7(), ...mutation }));
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations: envelopes })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    return parsed.results;
  };
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const [result] = await runAll(userId, [{ name, args }]);
    if (!result) throw new Error('expected one result');
    return result;
  };
  const assign = (issueId: string, assignee: string | null, as = owner()) =>
    run(as, 'issue.set_assignee', { issue_id: issueId, assignee_id: assignee });
  const markSeen = (userId: string, issueId: string) => run(userId, 'assignment.mark_seen', { issue_id: issueId });
  const markAllSeen = (userId: string) => run(userId, 'assignment.mark_all_seen', {});

  const markerOf = async (issueId: string) =>
    (await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issueId)))[0];
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const unseenOf = (userId: string) =>
    database.db
      .select()
      .from(assignmentMarker)
      .where(and(eq(assignmentMarker.userId, userId), isNull(assignmentMarker.assignmentSeenAt)));
  const newIssue = () => createIssue(database.db, { projectId: fixture.public.project.id });
  /** An issue assigned to `assignee` by the owner, and its marker. */
  const assigned = async (assignee: string) => {
    const target = await newIssue();
    expect(await assign(target.id, assignee)).toMatchObject({ status: 'applied' });
    const marker = await markerOf(target.id);
    if (!marker) throw new Error('the assignment wrote no marker');
    return { target, marker };
  };

  describe('assignment.mark_seen', () => {
    it('marks the person’s own marker as seen and syncs it to them only, without touching the issue or Activity', async () => {
      const { target, marker } = await assigned(ana());
      expect(marker.assignmentSeenAt).toBeNull();
      const events = await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, target.id));
      const before = await changesOf(marker.id);
      const issueBefore = (await database.db.select().from(issue).where(eq(issue.id, target.id)))[0];

      expect(await markSeen(ana(), target.id)).toEqual({
        mutation_id: expect.any(String),
        status: 'applied',
        result: {},
      });

      expect((await markerOf(target.id))?.assignmentSeenAt).toBeInstanceOf(Date);
      const after = await changesOf(marker.id);
      expect(after.slice(before.length).map(({ op, userId }) => ({ op, userId }))).toEqual([
        { op: 'upsert', userId: ana() },
      ]);
      // A marker is not issue data: the issue row, its changes and its Activity stay as they were.
      expect(await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, target.id))).toEqual(
        events,
      );
      expect((await database.db.select().from(issue).where(eq(issue.id, target.id)))[0]).toEqual(issueBefore);
    });

    it('is a no-op for a marker that is seen already: no second change', async () => {
      const { target, marker } = await assigned(ana());
      await markSeen(ana(), target.id);
      const seenAt = (await markerOf(target.id))?.assignmentSeenAt;
      const before = await changesOf(marker.id);

      expect(await markSeen(ana(), target.id)).toMatchObject({ status: 'applied', result: {} });
      expect((await markerOf(target.id))?.assignmentSeenAt).toEqual(seenAt);
      expect(await changesOf(marker.id)).toHaveLength(before.length);
    });

    it('leaves the marker of another person alone, as a no-op that tells nothing', async () => {
      const { target, marker } = await assigned(ana());
      const before = await changesOf(marker.id);

      // Ben and the owner can see the issue, and neither is its assignee.
      for (const person of [ben(), owner()]) {
        expect(await markSeen(person, target.id)).toMatchObject({ status: 'applied', result: {} });
      }
      expect((await markerOf(target.id))?.assignmentSeenAt).toBeNull();
      expect(await changesOf(marker.id)).toHaveLength(before.length);
    });

    it('is a no-op for an issue that has no marker for the person (unassigned, or assigned to oneself)', async () => {
      const unassigned = await newIssue();
      expect(await markSeen(ana(), unassigned.id)).toMatchObject({ status: 'applied' });

      // Assigning yourself leaves no marker that shows (F16).
      const own = await newIssue();
      expect(await assign(own.id, ana(), ana())).toMatchObject({ status: 'applied' });
      const marker = await markerOf(own.id);
      expect(marker?.assignmentSeenAt).toEqual(marker?.assignedAt);
      expect(await unseenOf(ana())).not.toContainEqual(expect.objectContaining({ issueId: own.id }));
      const before = await changesOf(marker?.id ?? '');
      expect(await markSeen(ana(), own.id)).toMatchObject({ status: 'applied' });
      expect(await changesOf(marker?.id ?? '')).toHaveLength(before.length);
    });

    it('is not_found for an issue that does not exist and for one in a project the person can’t see', async () => {
      expect(await markSeen(ana(), uuid7())).toMatchObject({ status: 'rejected', code: 'not_found' });

      // A marker that should not exist (access was taken away without the rule that deletes it) is not touched, and
      // the answer is the same as for a missing issue.
      const hidden = await createIssue(database.db, { projectId: fixture.private.project.id });
      await database.db
        .insert(assignmentMarker)
        .values({ issueId: hidden.id, userId: ana(), assignedAt: new Date(), assignmentSeenAt: null });
      expect(await markSeen(ana(), hidden.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect((await markerOf(hidden.id))?.assignmentSeenAt).toBeNull();
    });

    it('still works in an archived project: seeing an assignment is not an edit', async () => {
      const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
      const target = await createIssue(database.db, { projectId: archived.id });
      await database.db.update(issue).set({ assigneeId: ana() }).where(eq(issue.id, target.id));
      await database.db
        .insert(assignmentMarker)
        .values({ issueId: target.id, userId: ana(), assignedAt: new Date(), assignmentSeenAt: null });

      expect(await markSeen(ana(), target.id)).toMatchObject({ status: 'applied' });
      expect((await markerOf(target.id))?.assignmentSeenAt).toBeInstanceOf(Date);
    });

    it('answers a marker that was deleted by an unassignment: the issue is still visible, so a no-op', async () => {
      const { target } = await assigned(ana());
      expect(await assign(target.id, null)).toMatchObject({ status: 'applied' });
      expect(await markerOf(target.id)).toBeUndefined();
      expect(await markSeen(ana(), target.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await markerOf(target.id)).toBeUndefined();
    });

    it('is not_found once the issue left the person’s sight (moved into a private project): the marker went with it', async () => {
      const { target } = await assigned(ana());
      expect(
        await run(owner(), 'issue.move', { issue_id: target.id, project_id: fixture.private.project.id }),
      ).toMatchObject({ status: 'applied' });
      expect(await markerOf(target.id)).toBeUndefined();
      expect(await markSeen(ana(), target.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
    });

    it('lets two devices mark the same marker at once: both applied, one change', async () => {
      const { target, marker } = await assigned(ana());
      const before = await changesOf(marker.id);
      const results = await Promise.all([markSeen(ana(), target.id), markSeen(ana(), target.id)]);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await changesOf(marker.id)).toHaveLength(before.length + 1);
    });

    it('survives a reassignment that races with it: the new assignee’s marker is not touched, the old one is gone', async () => {
      const { target, marker } = await assigned(ana());
      const [seen, reassigned] = await Promise.all([markSeen(ana(), target.id), assign(target.id, ben())]);
      expect(seen).toMatchObject({ status: 'applied' });
      expect(reassigned).toMatchObject({ status: 'applied' });
      // Whichever came first, the issue ends with one marker: Ben's, unseen.
      const current = await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, target.id));
      expect(current).toHaveLength(1);
      expect(current[0]).toMatchObject({ userId: ben(), assignmentSeenAt: null });
      expect(current[0]?.id).not.toBe(marker.id);
      // Ana's marker was deleted last, so a pull that replays its changes in order ends with it gone.
      expect((await changesOf(marker.id)).at(-1)).toMatchObject({ op: 'delete', userId: ana() });
    });
  });

  describe('assignment.mark_all_seen', () => {
    it('marks every unseen marker of the person and nobody else’s, one upsert each', async () => {
      const first = await assigned(ana());
      const second = await assigned(ana());
      const others = await assigned(ben());
      const alreadySeen = await assigned(ana());
      await markSeen(ana(), alreadySeen.target.id);
      const seenAt = (await markerOf(alreadySeen.target.id))?.assignmentSeenAt;
      const lengths = new Map<string, number>();
      for (const { marker } of [first, second, others, alreadySeen]) {
        lengths.set(marker.id, (await changesOf(marker.id)).length);
      }

      expect(await markAllSeen(ana())).toMatchObject({ status: 'applied', result: {} });

      expect(await unseenOf(ana())).toEqual([]);
      expect((await markerOf(others.target.id))?.assignmentSeenAt).toBeNull();
      expect((await markerOf(alreadySeen.target.id))?.assignmentSeenAt).toEqual(seenAt);
      for (const { marker } of [first, second]) {
        const rows = await changesOf(marker.id);
        expect(rows.length - (lengths.get(marker.id) ?? 0)).toBe(1);
        expect(rows.at(-1)).toMatchObject({ op: 'upsert', userId: ana() });
      }
      for (const { marker } of [others, alreadySeen]) {
        expect(await changesOf(marker.id)).toHaveLength(lengths.get(marker.id) ?? -1);
      }
    });

    it('with nothing unseen is a no-op that writes no change', async () => {
      // A fresh workspace member with no assignment at all.
      const { marker } = await assigned(ben());
      await markAllSeen(ben());
      const before = await database.db.select().from(change).orderBy(asc(change.seq));
      expect(await markAllSeen(ben())).toMatchObject({ status: 'applied', result: {} });
      expect(await markAllSeen(ana())).toMatchObject({ status: 'applied', result: {} });
      expect(await database.db.select().from(change).orderBy(asc(change.seq))).toEqual(before);
      expect((await changesOf(marker.id)).at(-1)?.op).toBe('upsert');
    });

    it('runs twice in one push: the second finds nothing', async () => {
      const { marker } = await assigned(ana());
      const before = (await changesOf(marker.id)).length;
      const results = await runAll(ana(), [
        { name: 'assignment.mark_all_seen', args: {} },
        { name: 'assignment.mark_all_seen', args: {} },
      ]);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await changesOf(marker.id)).toHaveLength(before + 1);
    });

    it('doesn’t take the unseen markers of the person in another workspace', async () => {
      const other = await createLeakFixture(database.db);
      const issueInOther = await createIssue(database.db, { projectId: other.public.project.id });
      await database.db.update(issue).set({ assigneeId: ana() }).where(eq(issue.id, issueInOther.id));
      await database.db
        .insert(assignmentMarker)
        .values({ issueId: issueInOther.id, userId: ana(), assignedAt: new Date(), assignmentSeenAt: null });
      await assigned(ana());

      expect(await markAllSeen(ana())).toMatchObject({ status: 'applied' });
      expect((await markerOf(issueInOther.id))?.assignmentSeenAt).toBeNull();
    });
  });

  describe('who receives a marker (leak)', () => {
    /** A first sync as `userId`: the whole answer as text, to look for ids anywhere in it. */
    const firstSync = async (userId: string) => {
      const response = await request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, userId)
        .send({
          protocol_version: 1,
          workspace_id: fixture.workspace.id,
          cursor: null,
          held: { teams: [], projects: [] },
        })
        .expect(200);
      const body = pullResponseSchema.parse(response.body);
      return { text: response.text, body };
    };

    it('reaches only its assignee: no one else’s first sync or later pull names it, seen or not', async () => {
      const { target, marker } = await assigned(ana());
      const people = [owner(), ana(), ben()];

      for (const person of people) {
        const { text } = await firstSync(person);
        if (person === ana()) {
          expect(text).toContain(marker.id);
          expect(text).toContain('assignment_seen_at');
        } else {
          expect(text, `unseen marker in the first sync of ${person}`).not.toContain(marker.id);
        }
      }

      await markSeen(ana(), target.id);
      for (const person of people) {
        const { body, text } = await firstSync(person);
        if (person === ana()) {
          const row = body.type === 'changes' ? body.changes.find((entry) => entry.id === marker.id) : undefined;
          expect(row).toMatchObject({ entity: 'assignment_marker', op: 'upsert', row: { user_id: ana() } });
          expect(JSON.stringify(row)).not.toContain('"assignment_seen_at":null');
        } else {
          expect(text, `seen marker in the first sync of ${person}`).not.toContain(marker.id);
        }
      }
    });

    it('moves from one person to the next on a reassignment: a delete for the first, a new row for the second', async () => {
      const { target, marker } = await assigned(ana());
      expect(await assign(target.id, ben())).toMatchObject({ status: 'applied' });
      const next = await markerOf(target.id);

      expect((await firstSync(ana())).text).not.toContain(marker.id);
      expect((await firstSync(ana())).text).not.toContain(next?.id ?? 'no marker');
      expect((await firstSync(ben())).text).toContain(next?.id);
      expect((await firstSync(ben())).text).not.toContain(marker.id);
      expect((await changesOf(marker.id)).map(({ op, userId }) => ({ op, userId }))).toEqual([
        { op: 'upsert', userId: ana() },
        { op: 'delete', userId: ana() },
      ]);
    });
  });
  // Last: it leaves tens of thousands of rows behind. PostgreSQL takes at most 65,535 bind parameters in a statement.
  describe('assignment.mark_all_seen with more markers than that', () => {
    it('marks them all', { timeout: 120_000 }, async () => {
      const many = 65_536;
      // Seeded with triggers off: the rows only have to be there, and a search row per issue is slow to write here.
      await database.db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        await tx.execute(sql`
          with made as (
            insert into issue (project_id, number, title, creator_id)
            select ${fixture.public.project.id}, 1000000 + n, 'Issue ' || n, ${owner()}
            from generate_series(1, ${many}::int) as n
            returning id)
          insert into assignment_marker (issue_id, user_id, assigned_at) select id, ${ben()}, now() from made`);
      });

      expect((await markAllSeen(ben())).status).toBe('applied');
      expect(await unseenOf(ben())).toHaveLength(0);
    });
  });
});
