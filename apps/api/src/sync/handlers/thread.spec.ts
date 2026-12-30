import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationResultEntry, pullResponseSchema, pushResponseSchema } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, comment, notification, reaction } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createProject } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// Comment threads and reactions (#695) through the real endpoint: replies one level deep, `comment.set_resolved`,
// `reaction.add` and `reaction.remove`, who is told, and what a delete or a pull takes along.

let counter = 0;
const uuid7 = () => `0193f695-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('comment threads and reactions', () => {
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
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const projectMemberId = () => fixture.viewers.projectMember.actor.userId;
  const workspaceId = () => fixture.workspace.id;

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({
        protocol_version: 1,
        workspace_id: workspaceId(),
        client_id: uuid7(),
        mutations: [{ mutation_id: uuid7(), name, args }],
      })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected a result');
    return parsed.results[0];
  };
  const applied = async (userId: string, name: string, args: Record<string, unknown>) =>
    expect(await run(userId, name, args)).toMatchObject({ status: 'applied' });
  const rejected = async (userId: string, name: string, args: Record<string, unknown>, code: string) => {
    const written = await changeCount();
    expect(await run(userId, name, args)).toMatchObject({ status: 'rejected', code });
    expect(await changeCount()).toBe(written);
  };

  const pull = async (
    userId: string,
    cursor: string | null,
    held = { teams: [] as string[], projects: [] as string[] },
  ) => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), cursor, held })
      .expect(200);
    const parsed = pullResponseSchema.parse(response.body);
    if (parsed.type !== 'changes') throw new Error('expected changes');
    return parsed;
  };
  const watch = async (userId: string) => {
    const first = await pull(userId, null);
    const held = { teams: first.bootstrap.teams, projects: first.bootstrap.projects };
    return () => pull(userId, first.cursor, held);
  };
  const upserts = (pulled: Awaited<ReturnType<typeof pull>>, entity: string) =>
    pulled.changes.flatMap((entry) => (entry.entity === entity && 'row' in entry ? [entry.row] : []));
  const deletes = (pulled: Awaited<ReturnType<typeof pull>>, entity: string) =>
    pulled.changes.flatMap((entry) => (entry.entity === entity && entry.op === 'delete' ? [entry.id] : []));

  const changeCount = async () =>
    (await database.db.select().from(change).where(eq(change.workspaceId, workspaceId()))).length;
  const newIssue = (projectId = fixture.public.project.id, creatorId = owner()) =>
    createIssue(database.db, { projectId, creatorId });
  const write = async (userId: string, issueId: string, parentId?: string) => {
    const id = uuid7();
    await applied(userId, 'comment.create', {
      id,
      issue_id: issueId,
      body: parentId ? 'A reply' : 'A comment',
      ...(parentId && { parent_id: parentId }),
    });
    return id;
  };
  const commentRow = async (id: string) => (await database.db.select().from(comment).where(eq(comment.id, id)))[0];
  const kindsOf = async (commentId: string) =>
    (await database.db.select().from(activityEvent).where(eq(activityEvent.commentId, commentId))).map(
      (row) => row.kind,
    );
  const reactionsOf = (issueId: string) => database.db.select().from(reaction).where(eq(reaction.issueId, issueId));
  const toldOf = (issueId: string, userId: string) =>
    database.db
      .select()
      .from(notification)
      .where(and(eq(notification.issueId, issueId), eq(notification.userId, userId)));

  describe('replies', () => {
    it('keep their thread’s first comment, and tell its author they replied', async () => {
      const issue = await newIssue();
      const root = await write(teamMember(), issue.id);
      const seen = await watch(teamMember());
      const reply = await write(owner(), issue.id, root);

      expect(await commentRow(reply)).toMatchObject({ parentId: root, resolvedAt: null, resolvedBy: null });
      const pulled = await seen();
      expect(upserts(pulled, 'comment')).toEqual([expect.objectContaining({ id: reply, parent_id: root })]);
      expect(upserts(pulled, 'notification')).toEqual([
        expect.objectContaining({ type: 'commented', comment_id: reply, data: { parent_id: root } }),
      ]);
    });

    it('go one level deep, on one issue, under a comment that is there', async () => {
      const issue = await newIssue();
      const elsewhere = await newIssue();
      const root = await write(owner(), issue.id);
      const reply = await write(owner(), issue.id, root);
      const args = (parentId: string, issueId = issue.id) => ({
        id: uuid7(),
        issue_id: issueId,
        body: 'Refused',
        parent_id: parentId,
      });

      await rejected(owner(), 'comment.create', args(reply), 'invalid_parent');
      await rejected(owner(), 'comment.create', args(root, elsewhere.id), 'not_found');
      await rejected(owner(), 'comment.create', args(uuid7()), 'not_found');
      await applied(owner(), 'comment.delete', { comment_id: root });
      await rejected(owner(), 'comment.create', args(root), 'comment_deleted');
    });

    it('stay when the first comment is deleted, which takes its reactions along', async () => {
      const issue = await newIssue();
      const root = await write(owner(), issue.id);
      const reply = await write(teamMember(), issue.id, root);
      const mine = uuid7();
      await applied(teamMember(), 'reaction.add', { id: mine, issue_id: issue.id, comment_id: root, emoji: '👍' });
      const seen = await watch(teamMember());

      await applied(owner(), 'comment.delete', { comment_id: root });

      expect(await commentRow(reply)).toMatchObject({ parentId: root });
      expect(await reactionsOf(issue.id)).toEqual([]);
      const pulled = await seen();
      expect(deletes(pulled, 'comment')).toEqual([root]);
      expect(deletes(pulled, 'reaction')).toEqual([mine]);
    });
  });

  describe('comment.set_resolved', () => {
    const set = (commentId: string, resolved: boolean) => ({ comment_id: commentId, resolved });

    it('lets anyone who sees the issue resolve and reopen a thread, once each in Activity', async () => {
      const issue = await newIssue();
      const root = await write(owner(), issue.id);
      const seen = await watch(owner());

      await applied(teamMember(), 'comment.set_resolved', set(root, true));
      expect(await commentRow(root)).toMatchObject({ resolvedBy: teamMember(), resolvedAt: expect.any(Date) });
      const written = await changeCount();
      await applied(owner(), 'comment.set_resolved', set(root, true));
      expect(await changeCount()).toBe(written);
      expect(upserts(await seen(), 'comment')).toEqual([
        expect.objectContaining({ id: root, resolved_by: teamMember(), resolved_at: expect.any(String) }),
      ]);

      await applied(owner(), 'comment.set_resolved', set(root, false));
      expect(await commentRow(root)).toMatchObject({ resolvedBy: null, resolvedAt: null, editedAt: null });
      expect(await kindsOf(root)).toEqual(['comment_created', 'comment_resolved', 'comment_unresolved']);
    });

    it('is refused for a reply, a deleted comment, an issue out of sight and an archived project', async () => {
      const issue = await newIssue();
      const root = await write(owner(), issue.id);
      const reply = await write(owner(), issue.id, root);
      await rejected(owner(), 'comment.set_resolved', set(reply, true), 'invalid_parent');
      await rejected(nonMember(), 'comment.set_resolved', set(root, true), 'not_found');
      await rejected(owner(), 'comment.set_resolved', set(uuid7(), true), 'not_found');
      await applied(owner(), 'comment.delete', { comment_id: root });
      await rejected(owner(), 'comment.set_resolved', set(root, true), 'comment_deleted');

      const archived = await createProject(database.db, { teamId: fixture.team.id });
      const old = await newIssue(archived.id);
      const oldRoot = await write(owner(), old.id);
      await applied(owner(), 'project.archive', { project_id: archived.id });
      await rejected(owner(), 'comment.set_resolved', set(oldRoot, true), 'archived');
    });
  });

  describe('reactions', () => {
    const add = (issueId: string, commentId: string | null, emoji = '👍', id = uuid7()) => ({
      id,
      issue_id: issueId,
      comment_id: commentId,
      emoji,
    });
    const take = (issueId: string, commentId: string | null, emoji = '👍') => ({
      issue_id: issueId,
      comment_id: commentId,
      emoji,
    });

    it('are one per person, emoji and target, and each person takes off only their own', async () => {
      const issue = await newIssue();
      const root = await write(owner(), issue.id);
      await applied(teamMember(), 'reaction.add', add(issue.id, root));
      const written = await changeCount();
      await applied(teamMember(), 'reaction.add', add(issue.id, root));
      expect(await changeCount()).toBe(written);
      await applied(owner(), 'reaction.add', add(issue.id, root));
      await applied(owner(), 'reaction.add', add(issue.id, root, '🎉'));
      await applied(owner(), 'reaction.add', add(issue.id, null));
      expect(await reactionsOf(issue.id)).toHaveLength(4);

      const seen = await watch(owner());
      await applied(teamMember(), 'reaction.remove', take(issue.id, root));
      expect((await reactionsOf(issue.id)).map((row) => row.userId)).toEqual([owner(), owner(), owner()]);
      expect(deletes(await seen(), 'reaction')).toHaveLength(1);
      const after = await changeCount();
      await applied(teamMember(), 'reaction.remove', take(issue.id, root));
      expect(await changeCount()).toBe(after);
    });

    it('tell the comment’s author, or the issue’s creator, once until they read it, and never oneself', async () => {
      const issue = await newIssue(fixture.public.project.id, projectMemberId());
      const root = await write(owner(), issue.id);
      await applied(owner(), 'reaction.add', add(issue.id, root));
      expect((await toldOf(issue.id, owner())).filter((row) => row.type === 'reacted')).toEqual([]);

      await applied(teamMember(), 'reaction.add', add(issue.id, root));
      await applied(teamMember(), 'reaction.add', add(issue.id, root, '🎉'));
      await applied(teamMember(), 'reaction.remove', take(issue.id, root));
      await applied(teamMember(), 'reaction.add', add(issue.id, root));
      await applied(teamMember(), 'reaction.add', add(issue.id, null, '🚀'));

      expect((await toldOf(issue.id, owner())).filter((row) => row.type === 'reacted')).toEqual([
        expect.objectContaining({ actorId: teamMember(), commentId: root, data: { emoji: '👍' } }),
      ]);
      expect((await toldOf(issue.id, projectMemberId())).filter((row) => row.type === 'reacted')).toEqual([
        expect.objectContaining({ actorId: teamMember(), commentId: null, data: { emoji: '🚀' } }),
      ]);
    });

    it('are refused for another issue’s comment, a deleted one, an issue out of sight, and text', async () => {
      const issue = await newIssue();
      const other = await newIssue();
      const root = await write(owner(), issue.id);
      await rejected(owner(), 'reaction.add', add(other.id, root), 'not_found');
      await rejected(owner(), 'reaction.add', add(issue.id, uuid7()), 'not_found');
      await rejected(nonMember(), 'reaction.add', add(issue.id, root), 'not_found');
      await rejected(nonMember(), 'reaction.remove', take(issue.id, root), 'not_found');
      for (const emoji of ['ok', '👍👍', '', '<b>']) {
        await rejected(owner(), 'reaction.add', add(issue.id, root, emoji), 'validation_failed');
      }
      const taken = uuid7();
      await applied(owner(), 'reaction.add', add(issue.id, root, '👍', taken));
      await rejected(owner(), 'reaction.add', add(issue.id, root, '🎉', taken), 'id_conflict');

      await applied(owner(), 'comment.delete', { comment_id: root });
      await rejected(owner(), 'reaction.add', add(issue.id, root), 'comment_deleted');
      // The delete already took it away, so removing it is done.
      const written = await changeCount();
      await applied(owner(), 'reaction.remove', take(issue.id, root));
      expect(await changeCount()).toBe(written);
    });

    it('move with their issue, out of sight of whoever does not see the new project', async () => {
      const issue = await newIssue();
      const id = uuid7();
      await applied(teamMember(), 'reaction.add', add(issue.id, null, '👀', id));
      const member = await watch(teamMember());
      const insider = await watch(projectMemberId());

      await applied(owner(), 'issue.move', { issue_id: issue.id, project_id: fixture.private.project.id });

      expect(upserts(await insider(), 'reaction')).toEqual([expect.objectContaining({ id, emoji: '👀' })]);
      const lost = await member();
      expect(upserts(lost, 'reaction')).toEqual([]);
      expect(deletes(lost, 'issue')).toEqual([issue.id]);
    });
  });
});
