import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationResultEntry, type NotificationType, pushResponseSchema } from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { change, issueSubscription, notification, notificationPreference } from '../../database/schema.js';
import { recordQueries } from '../../test/budget.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createIssue,
  createIssueSubscription,
  createNotificationPreference,
  createTeamMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// Mentions (#437; P7 to P9): who is told, and subscribed, when a comment or a description mentions someone, through the
// real push endpoint (the issue API runs the same handlers). The parser's own rules are in `mention.test.ts` of
// `@thrustq/shared`; the producers of the other types are `notify.spec.ts`.

let counter = 0;
const uuid7 = () => `0193f800-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('mentions', () => {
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

  const mention = (userId: string, name = 'Somebody') => `[@${name}](mention:${userId})`;
  const newIssue = (target: 'public' | 'private', overrides: Parameters<typeof createIssue>[1] = {}) =>
    createIssue(database.db, { projectId: fixture[target].project.id, creatorId: owner(), ...overrides });
  const commentOn = (userId: string, issueId: string, body: string, id = uuid7()) =>
    run(userId, 'comment.create', { id, issue_id: issueId, body }).then(() => id);
  const editComment = (userId: string, commentId: string, body: string) =>
    run(userId, 'comment.edit', { comment_id: commentId, body });
  const describe_ = (userId: string, issueId: string, description: string, version = 0) =>
    run(userId, 'issue.set_description', { issue_id: issueId, description, base_version: version });

  const notesOf = async (issueId: string, type: NotificationType = 'mentioned') =>
    (
      await database.db
        .select()
        .from(notification)
        .where(and(eq(notification.issueId, issueId), eq(notification.type, type)))
        .orderBy(asc(notification.userId))
    ).map((row) => ({ to: row.userId, by: row.actorId, comment: row.commentId, unread: row.readAt === null }));
  const toOf = async (issueId: string, type: NotificationType = 'mentioned') =>
    (await notesOf(issueId, type)).map((note) => note.to);
  const subscriptionsOf = async (issueId: string) =>
    (await database.db.select().from(issueSubscription).where(eq(issueSubscription.issueId, issueId)))
      .map((row) => [row.userId, row.subscribed] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1));
  const sorted = (...ids: string[]) => [...ids].sort();

  describe('a new comment', () => {
    it('tells each person it mentions, once, with the comment, and subscribes them', async () => {
      const target = await newIssue('public');
      const id = await commentOn(
        ana(),
        target.id,
        `${mention(ben(), 'Ben')} and ${mention(carol)}, again ${mention(ben(), 'Benjamin')}`,
      );

      const expected = sorted(ben(), carol).map((to) => ({ to, by: ana(), comment: id, unread: true }));
      expect(await notesOf(target.id)).toEqual(expected);
      expect(await subscriptionsOf(target.id)).toEqual(sorted(ben(), carol).map((userId) => [userId, true]));
    });

    it('records the rows for the devices of the mentioned person only', async () => {
      const target = await newIssue('public');
      await commentOn(ana(), target.id, mention(ben()));
      const [note] = await database.db
        .select()
        .from(notification)
        .where(and(eq(notification.issueId, target.id), eq(notification.type, 'mentioned')));
      const [subscription] = await database.db
        .select()
        .from(issueSubscription)
        .where(eq(issueSubscription.issueId, target.id));
      for (const [entity, id] of [
        ['notification', note?.id],
        ['issue_subscription', subscription?.id],
      ] as const) {
        const rows = await database.db
          .select()
          .from(change)
          .where(and(eq(change.entity, entity), eq(change.entityId, id ?? '')));
        expect(rows.map(({ op, userId, projectId }) => ({ op, userId, projectId }))).toEqual([
          { op: 'upsert', userId: ben(), projectId: fixture.public.project.id },
        ]);
      }
    });

    it('tells nobody about a mention in code, an image, a made-up id, or of the writer themselves', async () => {
      const target = await newIssue('public');
      await commentOn(
        ana(),
        target.id,
        [
          `\`${mention(ben())}\``,
          '```',
          mention(carol),
          '```',
          `![x](mention:${dave})`,
          '[@Nobody](mention:not-an-id)',
          `[@Nobody](mention:${uuid7()})`,
          mention(ana(), 'Me'),
        ].join('\n'),
      );
      expect(await notesOf(target.id)).toEqual([]);
      expect(await subscriptionsOf(target.id)).toEqual([]);
    });

    it('makes nothing for someone who cannot see the issue: no notification and no subscription', async () => {
      // `ana` sees the public project only, `nonMember` nothing, `removed` is a former member, the outsider is in
      // another workspace and `ghost` is no one.
      const ghost = uuid7();
      const outsider = fixture.viewers.outsider.actor.userId;
      const target = await newIssue('private');
      await commentOn(
        ben(),
        target.id,
        [ana(), nonMember(), removed(), outsider, ghost].map((id) => mention(id)).join(' '),
      );
      expect(await notesOf(target.id)).toEqual([]);
      expect(await subscriptionsOf(target.id)).toEqual([]);

      // The same people on the public issue: only the ones who can see it.
      const open = await newIssue('public');
      await commentOn(
        ben(),
        open.id,
        [ana(), nonMember(), removed(), outsider, ghost].map((id) => mention(id)).join(' '),
      );
      expect(await toOf(open.id)).toEqual([ana()]);
      expect(await subscriptionsOf(open.id)).toEqual([[ana(), true]]);
    });

    it('is made for a person who can see the issue because they are in its private project', async () => {
      const target = await newIssue('private');
      await commentOn(owner(), target.id, mention(ben()));
      expect(await toOf(target.id)).toEqual([ben()]);
    });

    it('respects the switches of P11: in-app off and email on still writes the row, both off writes none, and the subscription stays', async () => {
      const target = await newIssue('public');
      const prefer = (userId: string, inApp: boolean, email: boolean) =>
        createNotificationPreference(database.db, {
          userId,
          workspaceId: fixture.workspace.id,
          type: 'mentioned',
          inApp,
          email,
        });
      await prefer(ana(), false, true);
      await prefer(ben(), false, false);
      await commentOn(owner(), target.id, `${mention(ana())} ${mention(ben())} ${mention(carol)}`);
      expect(await toOf(target.id)).toEqual(sorted(ana(), carol));
      // Subscribing is not a notification: ben has switched them off, and is subscribed to the issue all the same.
      expect(await subscriptionsOf(target.id)).toEqual(sorted(ana(), ben(), carol).map((userId) => [userId, true]));
    });

    it('goes to a person who unsubscribed by hand, and leaves their unsubscribe in place', async () => {
      const target = await newIssue('public');
      await createIssueSubscription(database.db, { issueId: target.id, userId: ben(), subscribed: false });
      await createIssueSubscription(database.db, { issueId: target.id, userId: carol, subscribed: true });
      const before = await database.db.select().from(issueSubscription).where(eq(issueSubscription.issueId, target.id));
      await commentOn(ana(), target.id, `${mention(ben())} ${mention(carol)}`);

      expect(await toOf(target.id)).toEqual(sorted(ben(), carol));
      const after = await database.db.select().from(issueSubscription).where(eq(issueSubscription.issueId, target.id));
      expect(after).toEqual(before);
      // No change was written for rows that stayed as they were.
      const logged = await database.db
        .select()
        .from(change)
        .where(and(eq(change.entity, 'issue_subscription'), eq(change.entityId, before[0]?.id ?? '')));
      expect(logged).toEqual([]);
    });

    it('does not take the place of `commented`: a subscriber who is mentioned gets both, and a person subscribed by the mention gets only `mentioned`', async () => {
      const target = await newIssue('public');
      await createIssueSubscription(database.db, { issueId: target.id, userId: ben(), subscribed: true });
      await commentOn(ana(), target.id, `${mention(ben())} ${mention(carol)}`);
      expect(await toOf(target.id, 'commented')).toEqual(sorted(owner(), ben()));
      expect(await toOf(target.id)).toEqual(sorted(ben(), carol));
    });

    it('leaves nothing behind when the comment is rejected', async () => {
      const target = await newIssue('public');
      const id = await commentOn(ana(), target.id, 'first');
      const rejected = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, ana())
        .send({
          protocol_version: 1,
          workspace_id: fixture.workspace.id,
          client_id: uuid7(),
          mutations: [
            { mutation_id: uuid7(), name: 'comment.create', args: { id, issue_id: target.id, body: mention(ben()) } },
          ],
        })
        .expect(200);
      expect(JSON.stringify(rejected.body)).toContain('id_conflict');
      expect(await notesOf(target.id)).toEqual([]);
      expect(await subscriptionsOf(target.id)).toEqual([]);
    });
  });

  describe('an edited comment', () => {
    it('tells only the people who were not mentioned before, and not again for one that was', async () => {
      const target = await newIssue('public');
      const id = await commentOn(ana(), target.id, `first ${mention(ben())}`);
      expect(await toOf(target.id)).toEqual([ben()]);

      await editComment(ana(), id, `${mention(ben(), 'Ben B.')} and ${mention(carol)}`);
      expect(await toOf(target.id)).toEqual(sorted(ben(), carol));
      const notes = await notesOf(target.id);
      expect(notes.filter((note) => note.to === ben())).toHaveLength(1);
      expect(notes.find((note) => note.to === carol)?.comment).toBe(id);
    });

    it('tells nobody for an edit that mentions no one new, or that only moves or drops a mention', async () => {
      const target = await newIssue('public');
      const id = await commentOn(ana(), target.id, `a ${mention(ben())}`);
      await editComment(ana(), id, `moved: ${mention(ben())} b`);
      await editComment(ana(), id, 'no mention any more');
      expect(await notesOf(target.id)).toHaveLength(1);
    });

    it('tells a person again who is mentioned after the mention was taken out', async () => {
      const target = await newIssue('public');
      const id = await commentOn(ana(), target.id, mention(ben()));
      await editComment(ana(), id, 'removed');
      await editComment(ana(), id, mention(ben()));
      expect(await toOf(target.id)).toEqual([ben(), ben()]);
    });

    it('is not made for a mention that was in code and now is not, the other way round', async () => {
      const target = await newIssue('public');
      const id = await commentOn(ana(), target.id, `\`${mention(ben())}\``);
      expect(await notesOf(target.id)).toEqual([]);
      await editComment(ana(), id, mention(ben()));
      expect(await toOf(target.id)).toEqual([ben()]);
      await editComment(ana(), id, `\`${mention(ben())}\``);
      expect(await toOf(target.id)).toEqual([ben()]);
    });

    it('keeps a manual unsubscribe made after a mention, and subscribes only the new person', async () => {
      const target = await newIssue('public');
      const id = await commentOn(ana(), target.id, 'no mention');
      await editComment(ana(), id, mention(ben()));
      await run(ben(), 'issue.unsubscribe', { issue_id: target.id });
      await editComment(ana(), id, `${mention(ben())} ${mention(carol)}`);
      expect(await subscriptionsOf(target.id)).toEqual(
        sorted(ben(), carol).map((userId) => [userId, userId === carol]),
      );
    });
  });

  describe('a description', () => {
    it('tells and subscribes the people a new issue mentions, with no comment', async () => {
      const id = uuid7();
      await run(ana(), 'issue.create', {
        id,
        project_id: fixture.public.project.id,
        title: 'With a mention',
        description: `Please look, ${mention(ben())} and ${mention(carol)}.`,
      });
      expect(await notesOf(id)).toEqual(
        sorted(ben(), carol).map((to) => ({ to, by: ana(), comment: null, unread: true })),
      );
      // The creator is subscribed by the rules, and has no row.
      expect(await subscriptionsOf(id)).toEqual(sorted(ben(), carol).map((userId) => [userId, true]));
    });

    it('tells an assignee who is mentioned as well as assigned about both, and nobody about a created issue without a mention', async () => {
      const id = uuid7();
      await run(ana(), 'issue.create', {
        id,
        project_id: fixture.public.project.id,
        title: 'Assigned and mentioned',
        assignee_id: ben(),
        description: mention(ben()),
      });
      expect(await toOf(id, 'assigned')).toEqual([ben()]);
      expect(await toOf(id)).toEqual([ben()]);

      const plain = uuid7();
      await run(ana(), 'issue.create', { id: plain, project_id: fixture.public.project.id, title: 'Plain' });
      expect(await notesOf(plain)).toEqual([]);
    });

    it('tells only the people a changed description newly mentions', async () => {
      const target = await newIssue('public', { description: `old ${mention(ben())}` });
      await describe_(ana(), target.id, `new ${mention(ben())} ${mention(carol)}`);
      expect(await toOf(target.id)).toEqual([carol]);
      expect(await subscriptionsOf(target.id)).toEqual([[carol, true]]);

      await describe_(ana(), target.id, `again ${mention(ben())} ${mention(carol)} ${mention(dave)}`, 1);
      expect(await toOf(target.id)).toEqual(sorted(carol, dave));
    });

    it('tells nobody for a stale write, a write of the same text, or a mention of someone who cannot see the issue', async () => {
      const target = await newIssue('private', { description: 'text' });
      await describe_(ben(), target.id, `${mention(ana())} ${mention(nonMember())}`);
      expect(await notesOf(target.id)).toEqual([]);
      expect(await subscriptionsOf(target.id)).toEqual([]);

      const stale = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, ben())
        .send({
          protocol_version: 1,
          workspace_id: fixture.workspace.id,
          client_id: uuid7(),
          mutations: [
            {
              mutation_id: uuid7(),
              name: 'issue.set_description',
              args: { issue_id: target.id, description: mention(owner()), base_version: 0 },
            },
          ],
        })
        .expect(200);
      expect(JSON.stringify(stale.body)).toContain('description_conflict');
      expect(await notesOf(target.id)).toEqual([]);
    });

    it('is not made again by a write of the text the issue has', async () => {
      const target = await newIssue('public');
      await describe_(ana(), target.id, mention(ben()));
      await describe_(ana(), target.id, mention(ben()), 1);
      expect(await notesOf(target.id)).toHaveLength(1);
    });
  });

  describe('cost', () => {
    it('adds nothing to a comment with no mention, and a fixed number of statements however many people it mentions', async () => {
      const statements = async (body: string) => {
        const target = await newIssue('public');
        const recorder = recordQueries();
        try {
          await commentOn(dave, target.id, body);
        } finally {
          recorder.stop();
        }
        return recorder.queries.length;
      };
      const none = await statements('plain');
      const one = await statements(mention(ana()));
      const three = await statements([ana(), ben(), carol].map((id) => mention(id)).join(' '));
      expect(three).toBe(one);
      // Two statements for the mention (the notifications, the subscriptions) and the two sets of change rows.
      expect(one - none).toBeGreaterThan(0);
      // A mention of nobody who can be told still costs only the two statements.
      const nobody = await statements(mention(uuid7()));
      expect(nobody - none).toBeLessThan(one - none);
    });

    it('writes a crowd of mentions in chunks', async () => {
      const target = await newIssue('public');
      const people = await Promise.all(
        Array.from({ length: 60 }, () => createTeamMember(database.db, { teamId: fixture.team.id })),
      );
      await commentOn(ana(), target.id, people.map((person) => mention(person.userId)).join(' '));
      expect(await toOf(target.id)).toHaveLength(60);
      expect(await subscriptionsOf(target.id)).toHaveLength(60);
    });
  });
});
