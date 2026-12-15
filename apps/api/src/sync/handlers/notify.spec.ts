import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { change, issue, notification, notificationPreference } from '../../database/schema.js';
import { recordQueries } from '../../test/budget.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createComment,
  createIssue,
  createIssueSubscription,
  createNotificationPreference,
  createTeamMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// The notification producers (#434; P7, P8, P11): who is told when an issue is assigned, commented on or changes
// status, through the real push endpoint (the issue API runs the same handlers; `issue-api.spec.ts` compares the two).
// What the Inbox does with a notification is `notification.spec.ts`.

let counter = 0;
const uuid7 = () => `0193f800-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('notification producers', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;
  let carol: string;
  let dave: string;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
    // Two more people of the team, so they see the public project: neither is in the fixture's list of viewers.
    carol = (await createTeamMember(database.db, { teamId: fixture.team.id })).userId;
    dave = (await createTeamMember(database.db, { teamId: fixture.team.id })).userId;
  });

  afterAll(() => app?.close());
  // The switches of a test are its own: the people and the workspace are shared by the file.
  afterEach(() => database.db.delete(notificationPreference));

  const owner = () => fixture.viewers.owner.actor.userId;
  const ana = () => fixture.viewers.teamMember.actor.userId;
  const ben = () => fixture.viewers.projectMember.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const removed = () => fixture.viewers.removedMember.actor.userId;

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({
        protocol_version: 1,
        workspace_id: fixture.workspace.id,
        client_id: uuid7(),
        mutations: [{ mutation_id: uuid7(), name, args }],
      })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    const [result] = parsed.results;
    if (!result) throw new Error('expected one result');
    expect(result.status, JSON.stringify(result)).toBe('applied');
    return result;
  };

  const newIssue = (target: 'public' | 'private', overrides: Parameters<typeof createIssue>[1] = {}) =>
    createIssue(database.db, { projectId: fixture[target].project.id, creatorId: owner(), ...overrides });
  const setStatus = (userId: string, issueId: string, status: string) =>
    run(userId, 'issue.set_status', { issue_id: issueId, status });
  const setAssignee = (userId: string, issueId: string, assignee: string | null) =>
    run(userId, 'issue.set_assignee', { issue_id: issueId, assignee_id: assignee });
  const commentOn = (userId: string, issueId: string) =>
    run(userId, 'comment.create', { id: uuid7(), issue_id: issueId, body: 'A comment' });

  /** What the notifications of an issue say, without their ids and times. */
  const notesOf = async (issueId: string) => {
    const rows = await database.db
      .select()
      .from(notification)
      .where(eq(notification.issueId, issueId))
      .orderBy(asc(notification.type), asc(notification.userId));
    return rows.map((row) => ({
      to: row.userId,
      type: row.type,
      by: row.actorId,
      comment: row.commentId !== null,
      data: row.data,
      unread: row.readAt === null,
    }));
  };
  const recipients = async (issueId: string, type: string) =>
    (await notesOf(issueId)).filter((note) => note.type === type).map((note) => note.to);
  const sorted = (...ids: string[]) => [...ids].sort();
  const notificationChanges = async () =>
    (
      await database.db
        .select()
        .from(change)
        .where(and(eq(change.workspaceId, fixture.workspace.id), eq(change.entity, 'notification')))
        .orderBy(asc(change.seq))
    ).length;

  describe('assigned', () => {
    it('goes to the new assignee, as unread, with the person who assigned it and a change for their devices only', async () => {
      const target = await newIssue('public');
      const before = await notificationChanges();
      await setAssignee(ana(), target.id, ben());

      expect(await notesOf(target.id)).toEqual([
        { to: ben(), type: 'assigned', by: ana(), comment: false, data: {}, unread: true },
      ]);
      const [row] = await database.db.select().from(notification).where(eq(notification.issueId, target.id));
      const changes = await database.db
        .select()
        .from(change)
        .where(eq(change.entityId, row?.id ?? ''));
      expect(changes.map(({ op, userId, projectId }) => ({ op, userId, projectId }))).toEqual([
        { op: 'upsert', userId: ben(), projectId: fixture.public.project.id },
      ]);
      expect(await notificationChanges()).toBe(before + 1);
    });

    it('is not made for someone who assigns the issue to themselves, for an unassign or for the same assignee again', async () => {
      const target = await newIssue('public');
      await setAssignee(ben(), target.id, ben());
      await setAssignee(ben(), target.id, ben());
      await setAssignee(ben(), target.id, null);
      expect(await notesOf(target.id)).toEqual([]);

      await setAssignee(ana(), target.id, ben());
      await setAssignee(ana(), target.id, ben());
      expect(await recipients(target.id, 'assigned')).toEqual([ben()]);
    });

    it('is made when the issue is created with someone else as the assignee, and not for the creator or for no one', async () => {
      const create = (assignee: string | null, user: string) => {
        const id = uuid7();
        return run(user, 'issue.create', {
          id,
          project_id: fixture.public.project.id,
          title: 'Made with an assignee',
          assignee_id: assignee,
        }).then(() => id);
      };
      const forBen = await create(ben(), ana());
      expect(await notesOf(forBen)).toEqual([
        { to: ben(), type: 'assigned', by: ana(), comment: false, data: {}, unread: true },
      ]);
      expect(await notesOf(await create(ana(), ana()))).toEqual([]);
      expect(await notesOf(await create(null, ana()))).toEqual([]);
    });

    it('is made even for a person who unsubscribed from the issue by hand: the rule is "to the new assignee"', async () => {
      const target = await newIssue('public');
      await createIssueSubscription(database.db, { issueId: target.id, userId: ben(), subscribed: false });
      await setAssignee(ana(), target.id, ben());
      expect(await recipients(target.id, 'assigned')).toEqual([ben()]);
    });

    it('is not made when the in-app switch for assigned is off, and the others are not affected', async () => {
      const target = await newIssue('public');
      await createNotificationPreference(database.db, {
        userId: carol,
        workspaceId: fixture.workspace.id,
        type: 'assigned',
        inApp: false,
        email: true,
      });
      await setAssignee(ana(), target.id, carol);
      expect(await notesOf(target.id)).toEqual([]);
      const other = await newIssue('public', { assigneeId: carol });
      await commentOn(ana(), other.id);
      expect(await recipients(other.id, 'commented')).toEqual(sorted(owner(), carol));
    });
  });

  describe('commented and status_changed', () => {
    /** Made by the owner, assigned to Ana, with an earlier comment by Ben and Carol subscribed by hand. Dave is no one. */
    async function followedIssue() {
      const target = await newIssue('public', { assigneeId: ana() });
      await createComment(database.db, { issueId: target.id, authorId: ben() });
      await createIssueSubscription(database.db, { issueId: target.id, userId: carol, subscribed: true });
      return target;
    }

    it('commented goes to the creator, the assignee, the commenters and the manual subscribers, and to no one else', async () => {
      const target = await followedIssue();
      await commentOn(dave, target.id);

      expect(await recipients(target.id, 'commented')).toEqual(sorted(owner(), ana(), ben(), carol));
      const notes = await database.db.select().from(notification).where(eq(notification.issueId, target.id));
      const [first] = notes;
      expect(notes).toHaveLength(4);
      expect(notes.every((note) => note.type === 'commented' && note.actorId === dave && note.readAt === null)).toBe(
        true,
      );
      // Every one names the new comment, and has a change for its owner's devices only.
      expect(new Set(notes.map((note) => note.commentId)).size).toBe(1);
      expect(first?.commentId).not.toBeNull();
      const changes = await database.db.select().from(change).where(eq(change.entity, 'notification'));
      for (const note of notes) {
        const own = changes.filter((row) => row.entityId === note.id);
        expect(own.map(({ op, userId }) => ({ op, userId }))).toEqual([{ op: 'upsert', userId: note.userId }]);
      }
    });

    it('status_changed goes to the same people with the old and the new status, and not for a status the issue already has', async () => {
      const target = await followedIssue();
      await setStatus(dave, target.id, 'in_progress');
      expect(await notesOf(target.id)).toEqual(
        sorted(owner(), ana(), ben(), carol).map((to) => ({
          to,
          type: 'status_changed',
          by: dave,
          comment: false,
          data: { from: 'backlog', to: 'in_progress' },
          unread: true,
        })),
      );

      await setStatus(dave, target.id, 'in_progress');
      expect(await notesOf(target.id)).toHaveLength(4);
    });

    it('a person who comments becomes subscribed: Dave hears about the next status change', async () => {
      const target = await followedIssue();
      await commentOn(dave, target.id);
      await setStatus(owner(), target.id, 'done');
      expect(await recipients(target.id, 'status_changed')).toEqual(sorted(ana(), ben(), carol, dave));
    });

    it('make nothing for the person who made the change, even when they are the only subscriber', async () => {
      const target = await newIssue('public');
      const before = await notificationChanges();
      await commentOn(owner(), target.id);
      await setStatus(owner(), target.id, 'done');
      await setAssignee(owner(), target.id, owner());
      expect(await notesOf(target.id)).toEqual([]);
      expect(await notificationChanges()).toBe(before);
    });

    it('make nothing for a subscriber who cannot see the issue: a private issue, a person without access, a removed member', async () => {
      const target = await newIssue('private', { assigneeId: ben() });
      // Ana is in the team but not in the private project, and subscribed by hand (a row the Inbox would not show her);
      // the removed member wrote a comment before they left; the non-member has no access at all.
      await createIssueSubscription(database.db, { issueId: target.id, userId: ana(), subscribed: true });
      await createIssueSubscription(database.db, { issueId: target.id, userId: nonMember(), subscribed: true });
      await createComment(database.db, { issueId: target.id, authorId: removed() });

      await commentOn(ben(), target.id);
      await setStatus(ben(), target.id, 'in_progress');
      expect(await recipients(target.id, 'commented')).toEqual([owner()]);
      expect(await recipients(target.id, 'status_changed')).toEqual([owner()]);
    });

    it('follow the project the issue is in now: someone who lost access to the issue gets nothing', async () => {
      const target = await newIssue('public', { assigneeId: ana() });
      await database.db.update(issue).set({ projectId: fixture.private.project.id }).where(eq(issue.id, target.id));
      await commentOn(ben(), target.id);
      expect(await recipients(target.id, 'commented')).toEqual([owner()]);
    });

    it('make nothing for a person who unsubscribed by hand, whatever rule named them, and the others still hear', async () => {
      const target = await followedIssue();
      expect((await run(ana(), 'issue.unsubscribe', { issue_id: target.id })).status).toBe('applied');
      expect((await run(owner(), 'issue.unsubscribe', { issue_id: target.id })).status).toBe('applied');
      await commentOn(dave, target.id);
      await setStatus(dave, target.id, 'done');
      expect(await recipients(target.id, 'commented')).toEqual(sorted(ben(), carol));
      expect(await recipients(target.id, 'status_changed')).toEqual(sorted(ben(), carol));

      // A manual subscribe brings the person back, for what comes after it.
      expect((await run(ana(), 'issue.subscribe', { issue_id: target.id })).status).toBe('applied');
      await commentOn(dave, target.id);
      expect(await recipients(target.id, 'commented')).toEqual(sorted(ana(), ben(), ben(), carol, carol));
    });

    it('respect the in-app switch of the type: off for one type leaves the others alone, and a switch of another workspace counts for nothing', async () => {
      const target = await followedIssue();
      const preference = (userId: string, type: 'commented' | 'status_changed', inApp: boolean) =>
        createNotificationPreference(database.db, {
          userId,
          workspaceId: fixture.workspace.id,
          type,
          inApp,
          email: true,
        });
      await preference(ben(), 'commented', false);
      await preference(carol, 'status_changed', false);
      await preference(owner(), 'commented', true);

      await commentOn(dave, target.id);
      await setStatus(dave, target.id, 'done');
      expect(await recipients(target.id, 'commented')).toEqual(sorted(owner(), ana(), carol));
      expect(await recipients(target.id, 'status_changed')).toEqual(sorted(owner(), ana(), ben()));
    });

    it('are not made for a mutation that is rejected: a comment.create with an id in use', async () => {
      const target = await followedIssue();
      const taken = uuid7();
      await run(dave, 'comment.create', { id: taken, issue_id: target.id, body: 'First' });
      const before = (await notesOf(target.id)).length;

      const response = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, ana())
        .send({
          protocol_version: 1,
          workspace_id: fixture.workspace.id,
          client_id: uuid7(),
          mutations: [
            { mutation_id: uuid7(), name: 'comment.create', args: { id: taken, issue_id: target.id, body: 'Again' } },
          ],
        })
        .expect(200);
      const parsed = pushResponseSchema.parse(response.body);
      if (parsed.type !== 'results') throw new Error('expected results');
      expect(parsed.results[0]).toMatchObject({ status: 'rejected', code: 'id_conflict' });
      expect(await notesOf(target.id)).toHaveLength(before);
    });

    it('add a fixed number of statements to a push, however many people are told', async () => {
      // The statements of one push of `comment.create`: the transaction, the checks, the comment, its Activity, the
      // change log, and what the notifications add. Nobody to tell costs one (the insert that selects its recipients);
      // someone to tell costs four more (reading the rows' scope, the issue's project, the counter, the change rows), once for
      // all of them.
      const statements = async (target: { id: string }) => {
        const recorder = recordQueries();
        try {
          await commentOn(dave, target.id);
        } finally {
          recorder.stop();
        }
        return recorder.queries.length;
      };
      const alone = await newIssue('public', { creatorId: dave });
      const told = async (people: number) => {
        const target = await newIssue('public', { creatorId: owner() });
        for (const person of [ana(), ben(), carol].slice(0, people - 1)) {
          await createIssueSubscription(database.db, { issueId: target.id, userId: person, subscribed: true });
        }
        const count = await statements(target);
        expect((await notesOf(target.id)).length).toBe(people);
        return count;
      };
      const none = await statements(alone);
      const one = await told(1);
      const four = await told(4);
      expect(four).toBe(one);
      expect(one - none).toBe(4);
      expect(await notesOf(alone.id)).toEqual([]);
    });
  });
});
