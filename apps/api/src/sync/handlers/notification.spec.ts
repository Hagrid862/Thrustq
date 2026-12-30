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
import {
  activityEvent,
  change,
  comment,
  issue,
  issueSubscription,
  notification,
  notificationPreference,
  project,
  workspaceCounter,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createComment,
  createIssue,
  createIssueSubscription,
  createNotification,
  createNotificationPreference,
  createTeamMember,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// Notifications (#431; P7 to P11) through the real endpoints: `notification.mark_read`, `notification.mark_unread`,
// `notification.mark_all_read`, `issue.subscribe`, `issue.unsubscribe` and `notification_preference.set`. Every row is
// the person's own, in the user scope. The pull side (who receives which row, what a lost project purges) is in
// `pull-scopes.spec.ts`, `change-scope.spec.ts` and the leak suite.

let counter = 0;
const uuid7 = () => `0193f700-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('notification mutations', () => {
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
  const openIssue = () => fixture.public.issue.id;
  const secretIssue = () => fixture.private.issue.id;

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
  const applied = { mutation_id: expect.any(String), status: 'applied', result: {} };
  const notFound = { mutation_id: expect.any(String), status: 'rejected', code: 'not_found' };

  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const noteOf = async (id: string) =>
    (await database.db.select().from(notification).where(eq(notification.id, id)))[0];
  const note = (issueId: string, userId: string) =>
    createNotification(database.db, { issueId, userId, actorId: owner(), type: 'commented' });

  /** A pull that must answer `changes`. */
  const pullAs = async (userId: string, cursor: string | null, held: { teams: string[]; projects: string[] }) => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: fixture.workspace.id, cursor, held })
      .expect(200);
    const answer = pullResponseSchema.parse(response.body);
    if (answer.type !== 'changes') throw new Error(`expected changes, got ${JSON.stringify(answer)}`);
    return answer;
  };

  /**
   * Holds the change counter while the pushes start one by one, each stopping at it with its writes made and nothing
   * committed. They then commit in that order.
   */
  const inTurn = async (...pushes: (() => Promise<MutationResultEntry>)[]) => {
    const running: Promise<MutationResultEntry>[] = [];
    await database.db.transaction(async (tx) => {
      await tx
        .select()
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, fixture.workspace.id))
        .for('update');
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
    for (const result of await Promise.all(running)) expect(result).toMatchObject({ status: 'applied' });
  };

  describe('notification.mark_read and notification.mark_unread', () => {
    it('set and clear read_at on the person’s own notification, one upsert each, for that person’s devices only', async () => {
      const target = await note(openIssue(), ana());
      const issueBefore = (await database.db.select().from(issue).where(eq(issue.id, openIssue())))[0];
      const eventsBefore = await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, openIssue()));

      expect(await run(ana(), 'notification.mark_read', { notification_id: target.id })).toEqual(applied);
      expect((await noteOf(target.id))?.readAt).toBeInstanceOf(Date);
      expect(await run(ana(), 'notification.mark_unread', { notification_id: target.id })).toEqual(applied);
      expect((await noteOf(target.id))?.readAt).toBeNull();

      expect((await changesOf(target.id)).map(({ op, userId, projectId }) => ({ op, userId, projectId }))).toEqual([
        { op: 'upsert', userId: ana(), projectId: fixture.public.project.id },
        { op: 'upsert', userId: ana(), projectId: fixture.public.project.id },
      ]);
      // Not issue data: the issue and its Activity are as they were.
      expect((await database.db.select().from(issue).where(eq(issue.id, openIssue())))[0]).toEqual(issueBefore);
      expect(await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, openIssue()))).toEqual(
        eventsBefore,
      );
    });

    it('are no-ops, writing no change, for a notification that already has the value', async () => {
      const read = await createNotification(database.db, {
        issueId: openIssue(),
        userId: ana(),
        readAt: new Date('2026-12-01T09:00:00.000Z'),
      });
      const unread = await note(openIssue(), ana());
      expect(await run(ana(), 'notification.mark_read', { notification_id: read.id })).toEqual(applied);
      expect(await run(ana(), 'notification.mark_unread', { notification_id: unread.id })).toEqual(applied);
      expect((await noteOf(read.id))?.readAt?.toISOString()).toBe('2026-12-01T09:00:00.000Z');
      expect(await changesOf(read.id)).toEqual([]);
      expect(await changesOf(unread.id)).toEqual([]);
    });

    it('answer not_found for someone else’s notification, to the owner of the workspace too, and for one that does not exist', async () => {
      const theirs = await note(openIssue(), ana());
      for (const person of [owner(), ben()]) {
        expect(await run(person, 'notification.mark_read', { notification_id: theirs.id })).toMatchObject(notFound);
        expect(await run(person, 'notification.mark_unread', { notification_id: theirs.id })).toMatchObject(notFound);
      }
      expect(await run(ana(), 'notification.mark_read', { notification_id: uuid7() })).toMatchObject(notFound);
      expect((await noteOf(theirs.id))?.readAt).toBeNull();
      expect(await changesOf(theirs.id)).toEqual([]);
    });

    it('answer not_found for a notification about an issue the person can no longer see (P8), and leave it as it is', async () => {
      const hidden = await note(secretIssue(), ana());
      expect(await run(ana(), 'notification.mark_read', { notification_id: hidden.id })).toMatchObject(notFound);
      expect(await run(ana(), 'notification.mark_unread', { notification_id: hidden.id })).toMatchObject(notFound);
      expect((await noteOf(hidden.id))?.readAt).toBeNull();
      expect(await changesOf(hidden.id)).toEqual([]);
    });

    it('still work in an archived project: reading the Inbox is not an edit', async () => {
      const archived = await createIssue(database.db, { projectId: fixture.public.project.id });
      const target = await note(archived.id, ana());
      await database.db
        .update(project)
        .set({ archivedAt: new Date() })
        .where(eq(project.id, fixture.public.project.id));
      try {
        expect(await run(ana(), 'notification.mark_read', { notification_id: target.id })).toEqual(applied);
        expect((await noteOf(target.id))?.readAt).toBeInstanceOf(Date);
      } finally {
        await database.db.update(project).set({ archivedAt: null }).where(eq(project.id, fixture.public.project.id));
      }
    });

    it('do not stop a comment from being deleted: a notification keeps the comment’s id, and has no foreign key to it', async () => {
      const issueId = openIssue();
      const written = await createComment(database.db, { issueId, authorId: ana(), body: 'Only in Safari.' });
      const target = await createNotification(database.db, {
        issueId,
        userId: owner(),
        actorId: ana(),
        type: 'commented',
        commentId: written.id,
      });
      expect(await run(ana(), 'comment.delete', { comment_id: written.id })).toMatchObject({ status: 'applied' });
      expect(await database.db.select().from(comment).where(eq(comment.id, written.id))).toEqual([]);
      expect((await noteOf(target.id))?.commentId).toBe(written.id);
      expect(await run(owner(), 'notification.mark_read', { notification_id: target.id })).toEqual(applied);
    });
  });

  describe('notification.mark_all_read', () => {
    it('marks every unread notification of the person that they can see, one upsert each, and nothing of anyone else’s', async () => {
      const mine = await note(openIssue(), ana());
      const alsoMine = await note(openIssue(), ana());
      const alreadyRead = await createNotification(database.db, {
        issueId: openIssue(),
        userId: ana(),
        readAt: new Date('2026-12-01T09:00:00.000Z'),
      });
      const hidden = await note(secretIssue(), ana());
      const benNote = await note(openIssue(), ben());

      const before = await changesOf(mine.id);
      expect(await run(ana(), 'notification.mark_all_read', {})).toEqual(applied);

      for (const marked of [mine, alsoMine]) expect((await noteOf(marked.id))?.readAt).toBeInstanceOf(Date);
      expect((await noteOf(alreadyRead.id))?.readAt?.toISOString()).toBe('2026-12-01T09:00:00.000Z');
      expect((await noteOf(hidden.id))?.readAt).toBeNull();
      expect((await noteOf(benNote.id))?.readAt).toBeNull();
      expect((await changesOf(mine.id)).slice(before.length).map(({ op, userId }) => ({ op, userId }))).toEqual([
        { op: 'upsert', userId: ana() },
      ]);
      expect(await changesOf(alreadyRead.id)).toEqual([]);
      expect(await changesOf(hidden.id)).toEqual([]);
      expect(await changesOf(benNote.id)).toEqual([]);
    });

    it('marks more unread notifications than one statement can log (over 65,535 bind parameters), all in one mutation', async () => {
      // A new member of the team, who sees the public project.
      const person = (await createTeamMember(database.db, { teamId: fixture.team.id })).userId;
      const target = await createIssue(database.db, { projectId: fixture.public.project.id });
      const { id: workspaceId } = fixture.workspace;
      const COUNT = 8000;
      await database.db.insert(notification).values(
        Array.from({ length: COUNT }, () => ({
          workspaceId,
          userId: person,
          issueId: target.id,
          actorId: owner(),
          type: 'commented' as const,
        })),
      );
      expect(await run(person, 'notification.mark_all_read', {})).toEqual(applied);
      const unread = await database.db
        .select({ id: notification.id })
        .from(notification)
        .where(and(eq(notification.userId, person), isNull(notification.readAt)));
      expect(unread).toEqual([]);
      const logged = await database.db
        .select({ id: change.entityId })
        .from(change)
        .where(and(eq(change.workspaceId, workspaceId), eq(change.entity, 'notification'), eq(change.userId, person)));
      expect(logged).toHaveLength(COUNT);
    }, 60_000);

    it('writes the new scope when the issue moves while it runs, so the next pull is not a reset', async () => {
      const moving = await createIssue(database.db, { projectId: fixture.public.project.id });
      const row = await note(moving.id, ben());
      const first = await pullAs(ben(), null, { teams: [], projects: [] });
      const held = { teams: first.bootstrap.teams, projects: first.bootstrap.projects };

      // The move stops before it can write its changes, and "mark all read" runs while it is not committed.
      await inTurn(
        () => run(owner(), 'issue.move', { issue_id: moving.id, project_id: fixture.private.project.id }),
        () => run(ben(), 'notification.mark_all_read', {}),
      );

      expect((await noteOf(row.id))?.readAt).toBeInstanceOf(Date);
      expect((await changesOf(row.id)).at(-1)).toMatchObject({ projectId: fixture.private.project.id });
      const answer = await pullAs(ben(), first.cursor, held);
      expect(answer.changes).toContainEqual(expect.objectContaining({ entity: 'notification', id: row.id }));
    });

    it('leaves unread the rows of a type whose in-app switch is off (the Inbox hides them; the email digest needs them unread), #491', async () => {
      const person = (await createTeamMember(database.db, { teamId: fixture.team.id })).userId;
      const { id: workspaceId } = fixture.workspace;
      const make = (type: 'assigned' | 'mentioned' | 'commented' | 'status_changed') =>
        createNotification(database.db, { issueId: openIssue(), userId: person, actorId: owner(), type });
      const emailOnly = await make('assigned');
      const both = await make('commented');
      const defaultOn = await make('status_changed');
      const alsoEmailOnly = await make('mentioned');
      // In-app off and email on (what the digest reads), in-app off and email off, and one row that has in-app on.
      await createNotificationPreference(database.db, {
        userId: person,
        workspaceId,
        type: 'assigned',
        inApp: false,
        email: true,
      });
      await createNotificationPreference(database.db, {
        userId: person,
        workspaceId,
        type: 'mentioned',
        inApp: false,
        email: false,
      });
      await createNotificationPreference(database.db, {
        userId: person,
        workspaceId,
        type: 'commented',
        inApp: true,
        email: true,
      });

      expect(await run(person, 'notification.mark_all_read', {})).toEqual(applied);

      expect((await noteOf(emailOnly.id))?.readAt).toBeNull();
      expect((await noteOf(alsoEmailOnly.id))?.readAt).toBeNull();
      expect((await noteOf(both.id))?.readAt).toBeInstanceOf(Date);
      expect((await noteOf(defaultOn.id))?.readAt).toBeInstanceOf(Date);
      expect(await changesOf(emailOnly.id)).toEqual([]);
      expect(await changesOf(alsoEmailOnly.id)).toEqual([]);

      // The switch decides at the time of the mutation: with it back on, the same row is part of "all".
      expect(await run(person, 'notification_preference.set', { type: 'assigned', in_app: true })).toEqual(applied);
      expect(await run(person, 'notification.mark_all_read', {})).toEqual(applied);
      expect((await noteOf(emailOnly.id))?.readAt).toBeInstanceOf(Date);
      expect((await noteOf(alsoEmailOnly.id))?.readAt).toBeNull();
    });

    it('reads the switches of this workspace and this person only', async () => {
      const person = (await createTeamMember(database.db, { teamId: fixture.team.id })).userId;
      const other = (await createTeamMember(database.db, { teamId: fixture.team.id })).userId;
      const target = await createNotification(database.db, {
        issueId: openIssue(),
        userId: person,
        actorId: owner(),
        type: 'commented',
      });
      // Somebody else's switch, and the same person's switch in another workspace: neither hides this row.
      await createNotificationPreference(database.db, {
        userId: other,
        workspaceId: fixture.workspace.id,
        type: 'commented',
        inApp: false,
      });
      const elsewhere = await createNotification(database.db, { userId: person, actorId: owner() });
      await createNotificationPreference(database.db, {
        userId: person,
        workspaceId: elsewhere.workspaceId,
        type: 'commented',
        inApp: false,
      });

      expect(await run(person, 'notification.mark_all_read', {})).toEqual(applied);
      expect((await noteOf(target.id))?.readAt).toBeInstanceOf(Date);
    });

    it('is a no-op that writes no change when nothing is unread', async () => {
      const person = (await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id })).userId;
      const seqBefore = (await database.db.select().from(change).where(eq(change.workspaceId, fixture.workspace.id)))
        .length;
      expect(await run(person, 'notification.mark_all_read', {})).toEqual(applied);
      expect((await database.db.select().from(change).where(eq(change.workspaceId, fixture.workspace.id))).length).toBe(
        seqBefore,
      );
    });

    it('does not touch the person’s notifications in another workspace', async () => {
      const elsewhere = await createNotification(database.db, { userId: ana(), actorId: owner() });
      expect(elsewhere.workspaceId).not.toBe(fixture.workspace.id);
      expect(await run(ana(), 'notification.mark_all_read', {})).toEqual(applied);
      expect((await noteOf(elsewhere.id))?.readAt).toBeNull();
    });
  });

  describe('issue.subscribe and issue.unsubscribe', () => {
    const rowOf = async (userId: string, issueId: string) =>
      (
        await database.db
          .select()
          .from(issueSubscription)
          .where(and(eq(issueSubscription.userId, userId), eq(issueSubscription.issueId, issueId)))
      )[0];

    it('make the person’s one row for the issue, and flip it: the last choice wins', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id });
      expect(await run(ana(), 'issue.unsubscribe', { issue_id: target.id })).toEqual(applied);
      const first = await rowOf(ana(), target.id);
      expect(first).toMatchObject({ subscribed: false });

      expect(await run(ana(), 'issue.subscribe', { issue_id: target.id })).toEqual(applied);
      expect(await rowOf(ana(), target.id)).toMatchObject({ id: first?.id, subscribed: true });
      expect(await run(ana(), 'issue.unsubscribe', { issue_id: target.id })).toEqual(applied);
      expect(await rowOf(ana(), target.id)).toMatchObject({ id: first?.id, subscribed: false });

      const written = await changesOf(first?.id ?? '');
      expect(written.map(({ op, userId, projectId }) => ({ op, userId, projectId }))).toEqual(
        Array.from({ length: 3 }, () => ({ op: 'upsert', userId: ana(), projectId: fixture.public.project.id })),
      );
      // A choice of another person is another row.
      expect(await rowOf(ben(), target.id)).toBeUndefined();
    });

    it('are no-ops, writing no change, when the row already says so', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id });
      const existing = await createIssueSubscription(database.db, {
        issueId: target.id,
        userId: ana(),
        subscribed: true,
      });
      expect(await run(ana(), 'issue.subscribe', { issue_id: target.id })).toEqual(applied);
      expect(await changesOf(existing.id)).toEqual([]);
      expect(await run(ana(), 'issue.subscribe', { issue_id: target.id })).toEqual(applied);
      expect(
        (await database.db.select().from(issueSubscription).where(eq(issueSubscription.issueId, target.id))).length,
      ).toBe(1);
    });

    it('answer not_found for an issue the person cannot see, and write nothing', async () => {
      for (const name of ['issue.subscribe', 'issue.unsubscribe']) {
        expect(await run(ana(), name, { issue_id: secretIssue() })).toMatchObject(notFound);
        expect(await run(ana(), name, { issue_id: uuid7() })).toMatchObject(notFound);
      }
      expect(await rowOf(ana(), secretIssue())).toBeUndefined();
    });

    it('treat two devices of one person acting at once as one row', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id });
      const results = await Promise.all([
        run(ana(), 'issue.subscribe', { issue_id: target.id }),
        run(ana(), 'issue.subscribe', { issue_id: target.id }),
        run(ana(), 'issue.unsubscribe', { issue_id: target.id }),
      ]);
      for (const result of results) expect(result).toEqual(applied);
      expect(
        (await database.db.select().from(issueSubscription).where(eq(issueSubscription.issueId, target.id))).length,
      ).toBe(1);
    });
  });

  describe('notification_preference.set', () => {
    const rows = (userId: string) =>
      database.db.select().from(notificationPreference).where(eq(notificationPreference.userId, userId));

    it('makes the row from the defaults of P11 for a switch left out, then changes one switch at a time', async () => {
      const person = (await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id })).userId;
      expect(await run(person, 'notification_preference.set', { type: 'commented', email: true })).toEqual(applied);
      const [made] = await rows(person);
      expect(made).toMatchObject({ type: 'commented', inApp: true, email: true, workspaceId: fixture.workspace.id });

      expect(await run(person, 'notification_preference.set', { type: 'commented', in_app: false })).toEqual(applied);
      expect(await rows(person)).toMatchObject([{ id: made?.id, inApp: false, email: true }]);

      // `assigned` has email on by default: turning in-app off keeps it.
      expect(await run(person, 'notification_preference.set', { type: 'assigned', in_app: false })).toEqual(applied);
      expect((await rows(person)).find((row) => row.type === 'assigned')).toMatchObject({ inApp: false, email: true });

      const written = await changesOf(made?.id ?? '');
      expect(written.map(({ op, userId, projectId }) => ({ op, userId, projectId }))).toEqual([
        { op: 'upsert', userId: person, projectId: null },
        { op: 'upsert', userId: person, projectId: null },
      ]);
    });

    it('is a no-op, writing no change, when the row already has the values', async () => {
      const person = (await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id })).userId;
      const existing = await createNotificationPreference(database.db, {
        userId: person,
        workspaceId: fixture.workspace.id,
        type: 'status_changed',
        inApp: false,
        email: true,
      });
      expect(
        await run(person, 'notification_preference.set', { type: 'status_changed', in_app: false, email: true }),
      ).toEqual(applied);
      expect(await run(person, 'notification_preference.set', { type: 'status_changed', in_app: false })).toEqual(
        applied,
      );
      expect(await changesOf(existing.id)).toEqual([]);
    });

    it('sets only the person’s own row, per type and per workspace', async () => {
      const person = (await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id })).userId;
      const other = await createNotificationPreference(database.db, {
        userId: ana(),
        workspaceId: fixture.workspace.id,
        type: 'mentioned',
        email: false,
      });
      expect(await run(person, 'notification_preference.set', { type: 'mentioned', email: true })).toEqual(applied);
      expect(
        (await database.db.select().from(notificationPreference).where(eq(notificationPreference.id, other.id)))[0],
      ).toEqual(other);
      expect(await rows(person)).toHaveLength(1);
    });

    it('is refused when it names no switch', async () => {
      const response = await runAll(ana(), [{ name: 'notification_preference.set', args: { type: 'commented' } }]);
      expect(response[0]).toMatchObject({ status: 'rejected', code: 'validation_failed' });
    });
  });
});
