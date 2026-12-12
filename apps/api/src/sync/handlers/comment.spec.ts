import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  mutationRegistry,
  pullResponseSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, comment } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createComment, createIssue, createProject } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// The comment mutations through the real endpoint (#119): `comment.create`, `comment.edit` and `comment.delete`
// (offline). Only the author edits or deletes, a delete wins over a later edit, each writes one Activity entry, and
// what a pull brings to whom.

let counter = 0;
const uuid7 = () => `0193f600-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('comment mutations', () => {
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

  const pushAs = async (userId: string, mutations: MutationEnvelope[]): Promise<MutationResultEntry[]> => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    return parsed.results;
  };
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const [result] = await pushAs(userId, [{ mutation_id: uuid7(), name, args }]);
    if (!result) throw new Error('expected one result');
    return result;
  };
  const create = (userId: string, issueId: string, body = 'A comment', id = uuid7()) =>
    run(userId, 'comment.create', { id, issue_id: issueId, body }).then((result) => ({ id, result }));
  const edit = (userId: string, commentId: string, body: string) =>
    run(userId, 'comment.edit', { comment_id: commentId, body });
  const remove = (userId: string, commentId: string) => run(userId, 'comment.delete', { comment_id: commentId });

  const pull = async (
    userId: string,
    cursor: string | null,
    held: { teams: string[]; projects: string[] } = { teams: [], projects: [] },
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
  const baseline = async (userId: string) => {
    const first = await pull(userId, null);
    return { cursor: first.cursor, held: { teams: first.bootstrap.teams, projects: first.bootstrap.projects } };
  };
  const since = (userId: string, from: Awaited<ReturnType<typeof baseline>>) => pull(userId, from.cursor, from.held);
  const upserts = (pulled: Awaited<ReturnType<typeof pull>>, entity: string) =>
    pulled.changes.flatMap((entry) => (entry.entity === entity && 'row' in entry ? [entry.row] : []));
  const deletes = (pulled: Awaited<ReturnType<typeof pull>>, entity: string) =>
    pulled.changes.flatMap((entry) => (entry.entity === entity && entry.op === 'delete' ? [entry.id] : []));

  const commentRow = async (id: string) => (await database.db.select().from(comment).where(eq(comment.id, id)))[0];
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const eventsOf = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(eq(activityEvent.issueId, issueId))
      .orderBy(asc(activityEvent.createdAt));
  const commentEventsOf = async (commentId: string) =>
    (await database.db.select().from(activityEvent).where(eq(activityEvent.commentId, commentId))).map(
      (row) => row.kind,
    );
  const changeCount = async () =>
    (await database.db.select().from(change).where(eq(change.workspaceId, workspaceId()))).length;
  const newIssue = (projectId = fixture.public.project.id) => createIssue(database.db, { projectId });
  /** A comment the author wrote, with its `comment_created` entry, as an earlier push would have left it. */
  const seed = async (authorId: string, projectId = fixture.public.project.id, body = 'Seeded') => {
    const target = await newIssue(projectId);
    const row = await createComment(database.db, { issueId: target.id, authorId, body });
    return { issue: target, comment: row };
  };

  it('are offline mutations in the registry', () => {
    for (const name of ['comment.create', 'comment.edit', 'comment.delete'] as const) {
      expect(mutationRegistry.get(name).online, name).toBe(false);
    }
  });

  describe('comment.create', () => {
    it('writes the comment as the person, one comment_created entry and the changes, with the body as sent', async () => {
      const target = await newIssue();
      const before = await baseline(owner());
      const body = '  First line\n\n**bold**  ';

      const { id, result } = await create(teamMember(), target.id, body);
      expect(result).toMatchObject({ status: 'applied', result: {} });
      expect(await commentRow(id)).toMatchObject({
        issueId: target.id,
        authorId: teamMember(),
        body,
        editedAt: null,
      });
      const events = (await eventsOf(target.id)).filter((row) => row.kind === 'comment_created');
      expect(events).toEqual([expect.objectContaining({ actorId: teamMember(), data: {}, commentId: id })]);
      expect(await changesOf(id)).toEqual([
        expect.objectContaining({ entity: 'comment', op: 'upsert', projectId: fixture.public.project.id }),
      ]);
      expect(await changesOf(events[0]?.id ?? '')).toEqual([
        expect.objectContaining({ entity: 'activity_event', op: 'upsert', projectId: fixture.public.project.id }),
      ]);

      const pulled = await since(owner(), before);
      expect(upserts(pulled, 'comment')).toEqual([
        expect.objectContaining({ id, issue_id: target.id, author_id: teamMember(), body, edited_at: null }),
      ]);
      expect(upserts(pulled, 'activity_event')).toEqual([
        expect.objectContaining({ kind: 'comment_created', actor_id: teamMember(), comment_id: id }),
      ]);
    });

    it('works for anyone who sees the project, a private one included, and for nobody else', async () => {
      const privateIssue = await newIssue(fixture.private.project.id);
      for (const userId of [owner(), projectMemberId()]) {
        expect((await create(userId, privateIssue.id)).result.status, userId).toBe('applied');
      }
      const publicIssue = await newIssue();
      for (const userId of [owner(), teamMember(), projectMemberId()]) {
        expect((await create(userId, publicIssue.id)).result.status, userId).toBe('applied');
      }
      // In the workspace, in no team: the public project is not theirs to see.
      expect((await create(nonMember(), publicIssue.id)).result).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
    });

    it('does not show a private comment to someone who cannot see the project', async () => {
      const target = await newIssue(fixture.private.project.id);
      const memberBefore = await baseline(teamMember());
      const ownerBefore = await baseline(owner());
      const { id } = await create(projectMemberId(), target.id, 'Secret plan');
      const seen = await since(teamMember(), memberBefore);
      expect(JSON.stringify(seen)).not.toContain(id);
      expect(JSON.stringify(seen)).not.toContain('Secret plan');
      expect(upserts(seen, 'comment')).toEqual([]);
      expect(upserts(await since(owner(), ownerBefore), 'comment')).toHaveLength(1);
    });

    it('keeps every comment when several are written to one issue at once', async () => {
      const target = await newIssue();
      const ids = Array.from({ length: 6 }, () => uuid7());
      const results = await Promise.all(
        ids.map((id, index) =>
          create([owner(), teamMember(), projectMemberId()][index % 3] as string, target.id, 'Many', id),
        ),
      );
      expect(results.map(({ result }) => result.status)).toEqual(Array(6).fill('applied'));
      expect(await database.db.select().from(comment).where(eq(comment.issueId, target.id))).toHaveLength(6);
      expect((await eventsOf(target.id)).filter((row) => row.kind === 'comment_created')).toHaveLength(6);
    });

    it('creates one comment when the same id arrives at once, and rejects the rest id_conflict', async () => {
      const target = await newIssue();
      const other = await newIssue();
      const id = uuid7();
      const results = await Promise.all(
        [target, other, target, other, target].map((where, index) =>
          create([owner(), teamMember()][index % 2] as string, where.id, 'Same id', id),
        ),
      );
      const statuses = results.map(({ result }) =>
        result.status === 'applied' ? 'applied' : result.status === 'rejected' ? result.code : 'other',
      );
      expect(statuses.filter((status) => status === 'applied')).toHaveLength(1);
      expect(statuses.filter((status) => status === 'id_conflict')).toHaveLength(4);
      expect(await commentEventsOf(id)).toEqual(['comment_created']);
    });

    describe('is rejected', () => {
      const expectUntouched = async (run: () => Promise<MutationResultEntry>, code: string) => {
        const written = await changeCount();
        const rows = (await database.db.select().from(comment)).length;
        const events = (await database.db.select().from(activityEvent)).length;
        expect(await run()).toMatchObject({ status: 'rejected', code });
        expect(await changeCount()).toBe(written);
        expect(await database.db.select().from(comment)).toHaveLength(rows);
        expect(await database.db.select().from(activityEvent)).toHaveLength(events);
      };

      it('not_found for an issue the person cannot see, that does not exist, or that is in another workspace', async () => {
        const hidden = await newIssue(fixture.private.project.id);
        await expectUntouched(() => create(teamMember(), hidden.id).then((r) => r.result), 'not_found');
        await expectUntouched(() => create(nonMember(), fixture.public.issue.id).then((r) => r.result), 'not_found');
        await expectUntouched(() => create(owner(), uuid7()).then((r) => r.result), 'not_found');
        const other = await createProject(database.db);
        const foreign = await createIssue(database.db, { projectId: other.id });
        await expectUntouched(() => create(owner(), foreign.id).then((r) => r.result), 'not_found');
      });

      it('not_found for a comment on an issue whose creation was rejected, in the same push', async () => {
        const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
        const issueId = uuid7();
        const commentId = uuid7();
        const written = await changeCount();
        const results = await pushAs(owner(), [
          { mutation_id: uuid7(), name: 'issue.create', args: { id: issueId, project_id: archived.id, title: 'Late' } },
          { mutation_id: uuid7(), name: 'comment.create', args: { id: commentId, issue_id: issueId, body: 'Hello' } },
        ]);
        expect(results.map((result) => (result.status === 'rejected' ? result.code : result.status))).toEqual([
          'archived',
          'not_found',
        ]);
        expect(await commentRow(commentId)).toBeUndefined();
        expect(await changeCount()).toBe(written);
        // The same comment on an issue that was created is fine.
        const created = await pushAs(owner(), [
          {
            mutation_id: uuid7(),
            name: 'issue.create',
            args: { id: issueId, project_id: fixture.public.project.id, title: 'On time' },
          },
          { mutation_id: uuid7(), name: 'comment.create', args: { id: commentId, issue_id: issueId, body: 'Hello' } },
        ]);
        expect(created.map((result) => result.status)).toEqual(['applied', 'applied']);
        expect(await commentRow(commentId)).toMatchObject({ issueId, authorId: owner() });
      });

      it('archived for an issue of an archived project', async () => {
        const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
        const target = await createIssue(database.db, { projectId: archived.id });
        await expectUntouched(() => create(owner(), target.id).then((r) => r.result), 'archived');
      });

      it('id_conflict for an id a comment has, in any workspace, or had: a deleted comment cannot come back', async () => {
        const mine = await seed(owner());
        const target = await newIssue();
        const taken = await create(owner(), target.id, 'Original', uuid7());
        await expectUntouched(
          () => create(teamMember(), target.id, 'Again', taken.id).then((r) => r.result),
          'id_conflict',
        );
        await expectUntouched(
          () => create(owner(), target.id, 'Again', mine.comment.id).then((r) => r.result),
          'id_conflict',
        );
        const other = await createProject(database.db);
        const foreignIssue = await createIssue(database.db, { projectId: other.id });
        const foreign = await createComment(database.db, { issueId: foreignIssue.id });
        await expectUntouched(
          () => create(owner(), target.id, 'Again', foreign.id).then((r) => r.result),
          'id_conflict',
        );

        expect((await remove(owner(), taken.id)).status).toBe('applied');
        await expectUntouched(() => create(owner(), target.id, 'Back', taken.id).then((r) => r.result), 'id_conflict');
        expect(await commentRow(taken.id)).toBeUndefined();
      });

      it('validation_failed for an empty body, one that is too long, a bad id, or a key the mutation does not have', async () => {
        const target = await newIssue();
        const good = { id: uuid7(), issue_id: target.id, body: 'ok' };
        for (const args of [
          { ...good, body: '   \n ' },
          { ...good, body: '' },
          { ...good, body: 'x'.repeat(100_001) },
          { ...good, id: 'nope' },
          { ...good, id: '01939000-0000-4000-8000-000000000001' },
          { ...good, issue_id: 'nope' },
          { ...good, author_id: teamMember() },
          { id: good.id, issue_id: good.issue_id },
        ]) {
          expect(await run(owner(), 'comment.create', args), JSON.stringify(args).slice(0, 80)).toMatchObject({
            status: 'rejected',
            code: 'validation_failed',
          });
        }
        expect(await run(owner(), 'comment.create', { ...good, body: 'x'.repeat(100_000) })).toMatchObject({
          status: 'applied',
        });
      });

      it('for a person who is not in the workspace: the whole push is not found', async () => {
        for (const viewer of [fixture.viewers.outsider, fixture.viewers.removedMember]) {
          const response = await request(app.getHttpServer())
            .post('/api/sync/push')
            .set(TEST_USER_HEADER, viewer.actor.userId)
            .send({
              protocol_version: 1,
              workspace_id: workspaceId(),
              client_id: uuid7(),
              mutations: [
                {
                  mutation_id: uuid7(),
                  name: 'comment.create',
                  args: { id: uuid7(), issue_id: fixture.public.issue.id, body: 'Sneaky' },
                },
              ],
            });
          expect(response.status, viewer.name).toBe(404);
        }
        expect(await database.db.select().from(comment).where(eq(comment.body, 'Sneaky'))).toHaveLength(0);
      });
    });
  });

  describe('comment.edit', () => {
    it('changes the body and edited_at, writes one comment_edited entry, and the pull brings it', async () => {
      const { issue, comment: row } = await seed(teamMember(), fixture.public.project.id, 'Typo hete');
      const before = await baseline(owner());

      expect(await edit(teamMember(), row.id, 'Typo here')).toMatchObject({ status: 'applied', result: {} });
      const after = await commentRow(row.id);
      expect(after).toMatchObject({ body: 'Typo here', authorId: teamMember(), issueId: issue.id });
      expect(after?.editedAt).toBeInstanceOf(Date);
      expect(after?.createdAt).toEqual(row.createdAt);
      expect(await commentEventsOf(row.id)).toEqual(['comment_created', 'comment_edited']);
      const [event] = (await eventsOf(issue.id)).filter((entry) => entry.kind === 'comment_edited');
      expect(event).toMatchObject({ actorId: teamMember(), data: {}, commentId: row.id });
      expect(await changesOf(row.id)).toEqual([
        expect.objectContaining({ entity: 'comment', op: 'upsert', projectId: fixture.public.project.id }),
      ]);

      const pulled = await since(owner(), before);
      expect(upserts(pulled, 'comment')).toEqual([
        expect.objectContaining({ id: row.id, body: 'Typo here', edited_at: expect.any(String) }),
      ]);
      expect(upserts(pulled, 'activity_event')).toEqual([
        expect.objectContaining({ kind: 'comment_edited', comment_id: row.id }),
      ]);
    });

    it('is a no-op for the same text: no edited_at, no Activity, no change', async () => {
      const { issue, comment: row } = await seed(owner(), fixture.public.project.id, 'Unchanged ');
      const written = await changeCount();
      const events = (await eventsOf(issue.id)).length;
      expect(await edit(owner(), row.id, 'Unchanged ')).toMatchObject({ status: 'applied', result: {} });
      expect((await commentRow(row.id))?.editedAt).toBeNull();
      expect((await eventsOf(issue.id)).length).toBe(events);
      expect(await changeCount()).toBe(written);
      // A different amount of white space is a different text: the body is not trimmed.
      expect(await edit(owner(), row.id, 'Unchanged')).toMatchObject({ status: 'applied' });
      expect((await commentRow(row.id))?.body).toBe('Unchanged');
    });

    it('applies two edits from two devices of the author in arrival order, both in Activity', async () => {
      const { comment: row } = await seed(owner());
      const results = await Promise.all([edit(owner(), row.id, 'From phone'), edit(owner(), row.id, 'From laptop')]);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(['From phone', 'From laptop']).toContain((await commentRow(row.id))?.body);
      expect((await commentEventsOf(row.id)).filter((kind) => kind === 'comment_edited')).toHaveLength(2);
    });

    describe('is rejected', () => {
      const expectUntouched = async (target: string, run: () => Promise<MutationResultEntry>, code: string) => {
        const written = await changeCount();
        const before = await commentRow(target);
        const events = (await database.db.select().from(activityEvent)).length;
        expect(await run()).toMatchObject({ status: 'rejected', code });
        expect(await changeCount()).toBe(written);
        expect(await commentRow(target)).toEqual(before);
        expect(await database.db.select().from(activityEvent)).toHaveLength(events);
      };

      it('forbidden for someone other than the author, an owner included, and writes nothing', async () => {
        const { comment: row } = await seed(teamMember(), fixture.public.project.id, 'Mine');
        for (const userId of [owner(), projectMemberId()]) {
          await expectUntouched(row.id, () => edit(userId, row.id, 'Not yours'), 'forbidden');
        }
        // Not in the team: the project isn't theirs to see, so the comment isn't found.
        await expectUntouched(row.id, () => edit(nonMember(), row.id, 'Not yours'), 'not_found');
        expect((await commentRow(row.id))?.body).toBe('Mine');
        const mine = await seed(owner(), fixture.private.project.id);
        await expectUntouched(
          mine.comment.id,
          () => edit(projectMemberId(), mine.comment.id, 'Not yours'),
          'forbidden',
        );
      });

      it('not_found, not forbidden, for a comment on an issue the person cannot see: nothing says it exists', async () => {
        const { comment: hidden } = await seed(owner(), fixture.private.project.id, 'Hidden');
        await expectUntouched(hidden.id, () => edit(teamMember(), hidden.id, 'Peek'), 'not_found');
        await expectUntouched(hidden.id, () => edit(nonMember(), hidden.id, 'Peek'), 'not_found');
        expect(await edit(teamMember(), uuid7(), 'Nothing here')).toMatchObject({
          status: 'rejected',
          code: 'not_found',
        });
        const other = await createProject(database.db);
        const foreignIssue = await createIssue(database.db, { projectId: other.id });
        const foreign = await createComment(database.db, { issueId: foreignIssue.id });
        await expectUntouched(foreign.id, () => edit(owner(), foreign.id, 'Elsewhere'), 'not_found');
      });

      it('not_found for the comment of an issue that moved to a project the person cannot see', async () => {
        const { issue, comment: row } = await seed(teamMember(), fixture.public.project.id, 'Before the move');
        const moved = await run(owner(), 'issue.move', { issue_id: issue.id, project_id: fixture.private.project.id });
        expect(moved.status).toBe('applied');
        await expectUntouched(row.id, () => edit(teamMember(), row.id, 'After the move'), 'not_found');
        // Someone who sees the new project, and is the author, still edits it.
        const own = await seed(projectMemberId(), fixture.public.project.id, 'Mine');
        await run(owner(), 'issue.move', { issue_id: own.issue.id, project_id: fixture.private.project.id });
        expect(await edit(projectMemberId(), own.comment.id, 'Edited after the move')).toMatchObject({
          status: 'applied',
        });
      });

      it('archived for a comment in an archived project', async () => {
        const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
        const { comment: row } = await seed(owner(), archived.id);
        await expectUntouched(row.id, () => edit(owner(), row.id, 'Too late'), 'archived');
      });

      it('comment_deleted for a comment that was deleted, with the code the toast needs, and writes nothing', async () => {
        const { issue, comment: row } = await seed(teamMember(), fixture.public.project.id, 'Soon gone');
        expect((await remove(teamMember(), row.id)).status).toBe('applied');
        const written = await changeCount();
        const events = (await eventsOf(issue.id)).length;
        for (const userId of [teamMember(), owner(), projectMemberId()]) {
          expect(await edit(userId, row.id, 'Late edit'), userId).toMatchObject({
            status: 'rejected',
            code: 'comment_deleted',
          });
        }
        expect(await commentRow(row.id)).toBeUndefined();
        expect(await changeCount()).toBe(written);
        expect((await eventsOf(issue.id)).length).toBe(events);
      });

      it('not_found, not comment_deleted, for a deleted comment on an issue the person cannot see', async () => {
        const { comment: row } = await seed(owner(), fixture.private.project.id, 'Secret');
        expect((await remove(owner(), row.id)).status).toBe('applied');
        expect(await edit(teamMember(), row.id, 'Late')).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(await edit(nonMember(), row.id, 'Late')).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(await edit(projectMemberId(), row.id, 'Late')).toMatchObject({
          status: 'rejected',
          code: 'comment_deleted',
        });
      });

      it('validation_failed for an empty or too long body, a bad id, or a key the mutation does not have', async () => {
        const { comment: row } = await seed(owner());
        for (const args of [
          { comment_id: row.id, body: ' ' },
          { comment_id: row.id, body: 'x'.repeat(100_001) },
          { comment_id: 'nope', body: 'ok' },
          { comment_id: row.id, body: 'ok', author_id: owner() },
          { comment_id: row.id },
        ]) {
          expect(await run(owner(), 'comment.edit', args)).toMatchObject({
            status: 'rejected',
            code: 'validation_failed',
          });
        }
      });
    });
  });

  describe('comment.delete', () => {
    it('removes the row, keeps the comment id in a comment_deleted entry, and the pull brings the delete', async () => {
      const { issue, comment: row } = await seed(teamMember(), fixture.public.project.id, 'To delete');
      const before = await baseline(owner());

      expect(await remove(teamMember(), row.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await commentRow(row.id)).toBeUndefined();
      // The earlier entries stay, and the new one names the comment without a foreign key.
      expect(await commentEventsOf(row.id)).toEqual(['comment_created', 'comment_deleted']);
      const [event] = (await eventsOf(issue.id)).filter((entry) => entry.kind === 'comment_deleted');
      expect(event).toMatchObject({ actorId: teamMember(), data: {}, commentId: row.id });
      expect(await changesOf(row.id)).toEqual([
        expect.objectContaining({ entity: 'comment', op: 'delete', projectId: fixture.public.project.id }),
      ]);

      const pulled = await since(owner(), before);
      expect(deletes(pulled, 'comment')).toEqual([row.id]);
      expect(upserts(pulled, 'comment')).toEqual([]);
      expect(upserts(pulled, 'activity_event')).toEqual([
        expect.objectContaining({ kind: 'comment_deleted', actor_id: teamMember(), comment_id: row.id }),
      ]);
    });

    it('is a no-op the second time for the author, from another device', async () => {
      const { issue, comment: row } = await seed(owner());
      expect((await remove(owner(), row.id)).status).toBe('applied');
      const written = await changeCount();
      const events = (await eventsOf(issue.id)).length;
      expect(await remove(owner(), row.id)).toMatchObject({ status: 'applied', result: {} });
      expect(await changeCount()).toBe(written);
      expect((await eventsOf(issue.id)).length).toBe(events);
    });

    it('writes one entry and one delete when two devices delete at once', async () => {
      const { comment: row } = await seed(owner());
      const results = await Promise.all([remove(owner(), row.id), remove(owner(), row.id), remove(owner(), row.id)]);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied', 'applied']);
      expect(await commentEventsOf(row.id)).toEqual(['comment_created', 'comment_deleted']);
      expect((await changesOf(row.id)).filter((entry) => entry.op === 'delete')).toHaveLength(1);
    });

    it('lets a delete win over an edit, in either order, and never leaves a half-written state', async () => {
      for (let round = 0; round < 6; round++) {
        const { comment: row } = await seed(owner());
        const [edited, deleted] = await Promise.all([
          edit(owner(), row.id, `Racing ${round}`),
          remove(owner(), row.id),
        ]);
        expect(deleted.status).toBe('applied');
        expect(edited.status === 'applied' || (edited.status === 'rejected' && edited.code === 'comment_deleted')).toBe(
          true,
        );
        expect(await commentRow(row.id)).toBeUndefined();
        const kinds = await commentEventsOf(row.id);
        expect(kinds.filter((kind) => kind === 'comment_deleted')).toHaveLength(1);
        expect(kinds.includes('comment_edited')).toBe(edited.status === 'applied');
      }
    });

    it('rejects an edit queued after a delete in the same push', async () => {
      const { comment: row } = await seed(owner());
      const results = await pushAs(owner(), [
        { mutation_id: uuid7(), name: 'comment.delete', args: { comment_id: row.id } },
        { mutation_id: uuid7(), name: 'comment.edit', args: { comment_id: row.id, body: 'Too late' } },
      ]);
      expect(results.map((result) => (result.status === 'rejected' ? result.code : result.status))).toEqual([
        'applied',
        'comment_deleted',
      ]);
    });

    describe('is rejected', () => {
      const expectUntouched = async (target: string, run: () => Promise<MutationResultEntry>, code: string) => {
        const written = await changeCount();
        const events = (await database.db.select().from(activityEvent)).length;
        const before = await commentRow(target);
        expect(await run()).toMatchObject({ status: 'rejected', code });
        expect(await changeCount()).toBe(written);
        expect(await commentRow(target)).toEqual(before);
        expect(await database.db.select().from(activityEvent)).toHaveLength(events);
      };

      it('forbidden for someone other than the author, an owner included', async () => {
        const { comment: row } = await seed(teamMember());
        for (const userId of [owner(), projectMemberId()]) {
          await expectUntouched(row.id, () => remove(userId, row.id), 'forbidden');
        }
        await expectUntouched(row.id, () => remove(nonMember(), row.id), 'not_found');
        expect(await commentRow(row.id)).toBeDefined();
      });

      it('forbidden for someone other than the author when the comment is already deleted', async () => {
        const { comment: row } = await seed(teamMember());
        expect((await remove(teamMember(), row.id)).status).toBe('applied');
        expect(await remove(owner(), row.id)).toMatchObject({ status: 'rejected', code: 'forbidden' });
      });

      it('not_found for a comment the person cannot see, deleted or not, or that never existed', async () => {
        const { comment: hidden } = await seed(owner(), fixture.private.project.id);
        await expectUntouched(hidden.id, () => remove(teamMember(), hidden.id), 'not_found');
        await expectUntouched(hidden.id, () => remove(nonMember(), hidden.id), 'not_found');
        expect(await remove(owner(), uuid7())).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect((await remove(owner(), hidden.id)).status).toBe('applied');
        expect(await remove(teamMember(), hidden.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
      });

      it('archived for a comment in an archived project', async () => {
        const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
        const { comment: row } = await seed(owner(), archived.id);
        await expectUntouched(row.id, () => remove(owner(), row.id), 'archived');
      });

      it('validation_failed for a bad id or a key the mutation does not have', async () => {
        for (const args of [{ comment_id: 'nope' }, {}, { comment_id: uuid7(), body: 'x' }]) {
          expect(await run(owner(), 'comment.delete', args)).toMatchObject({
            status: 'rejected',
            code: 'validation_failed',
          });
        }
      });
    });
  });

  describe('a comment and an issue that moves', () => {
    it('stays with the issue: whoever sees the new project gets the comment, whoever does not gets a delete', async () => {
      const { issue, comment: row } = await seed(teamMember(), fixture.public.project.id, 'Travels');
      const memberBefore = await baseline(teamMember());
      const projectMemberBefore = await baseline(projectMemberId());
      expect(
        (await run(owner(), 'issue.move', { issue_id: issue.id, project_id: fixture.private.project.id })).status,
      ).toBe('applied');
      expect(JSON.stringify(await since(projectMemberId(), projectMemberBefore))).toContain(row.id);
      const seen = await since(teamMember(), memberBefore);
      expect(upserts(seen, 'comment')).toEqual([]);
      expect(JSON.stringify(upserts(seen, 'activity_event'))).not.toContain(fixture.private.project.id);
    });

    it('is written to the project the issue is in when a move and a create run at once', async () => {
      for (let round = 0; round < 6; round++) {
        const target = await newIssue();
        const [moved, created] = await Promise.all([
          run(owner(), 'issue.move', { issue_id: target.id, project_id: fixture.private.project.id }),
          create(teamMember(), target.id, `Racing ${round}`),
        ]);
        expect(moved.status).toBe('applied');
        const rows = await database.db.select().from(comment).where(eq(comment.issueId, target.id));
        if (created.result.status === 'applied') {
          expect(rows).toHaveLength(1);
          expect((await eventsOf(target.id)).filter((entry) => entry.kind === 'comment_created')).toHaveLength(1);
        } else {
          // The create came after the move: the issue is out of sight, and nothing was written.
          expect(created.result).toMatchObject({ status: 'rejected', code: 'not_found' });
          expect(rows).toHaveLength(0);
          expect((await eventsOf(target.id)).filter((entry) => entry.kind === 'comment_created')).toHaveLength(0);
        }
      }
    });
  });
});
