import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, type PullResponse, pullResponseSchema, type SyncEntity } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { comment, issue, label, workspaceCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createIssue,
  createLabel,
  createProject,
  createTeam,
  createWorkspaceMember,
} from '../test/factories.js';
import { createLeakFixture, expectNoLeak, type LeakFixture } from '../test/leak.js';
import { changes } from './change-writer.js';
import { PullService } from './pull.service.js';

// `POST /api/sync/pull` for the project scope (#155): the cursor, the visibility filter at pull time, the collapse to
// current rows, the resets of a bad cursor or an inconsistent log, and that it all comes from one snapshot.

describe.runIf(hasTestDatabase)('POST /api/sync/pull', () => {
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
    // The fixture's rows were inserted without changes: log them, as their mutations would have.
    await record('project', fixture.public.project.id, fixture.private.project.id);
    await record('issue', fixture.public.issue.id, fixture.private.issue.id);
    await record('comment', fixture.public.comment.id, fixture.private.comment.id);
  });

  afterAll(() => app?.close());
  afterEach(() => vi.restoreAllMocks());

  const workspaceId = () => fixture.workspace.id;
  const owner = () => fixture.viewers.owner.actor.userId;
  const inTeam = () => fixture.viewers.teamMember.actor.userId;

  /** Writes an upsert change of each row, as a mutation would after writing it. */
  async function record(entity: SyncEntity, ...ids: string[]) {
    await database.db.transaction((tx) => changes.upsert(tx, entity, ids));
  }

  const lastSeq = async (id = workspaceId()) =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, id)))[0]?.lastSeq ?? 0;

  const send = (userId: string | null, body: Record<string, unknown>) => {
    const call = request(app.getHttpServer()).post('/api/sync/pull');
    return (userId ? call.set(TEST_USER_HEADER, userId) : call).send(body);
  };

  const pullBody = (cursor: string | null, workspace = workspaceId()) => ({
    protocol_version: 1,
    workspace_id: workspace,
    cursor,
    held: { teams: [], projects: [] },
  });

  /** Pulls as `userId` and returns the parsed `200` answer. */
  async function pull(userId: string, cursor: string | null, workspace = workspaceId()): Promise<PullResponse> {
    const response = await send(userId, pullBody(cursor, workspace));
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return pullResponseSchema.parse(response.body);
  }

  async function pullChanges(userId: string, cursor: string | null) {
    const answer = await pull(userId, cursor);
    if (answer.type !== 'changes') throw new Error(`expected changes, got ${JSON.stringify(answer)}`);
    return answer;
  }

  const ids = (answer: { changes: { entity: string; id: string; op: string }[] }) =>
    answer.changes.map(({ entity, id, op }) => `${op} ${entity} ${id}`);

  describe('the cursor', () => {
    it('answers the workspace last_seq as the cursor, and the changes after the one sent', async () => {
      const before = String(await lastSeq());
      const created = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'After' });
      await record('issue', created.id);

      const answer = await pullChanges(owner(), before);
      expect(answer.cursor).toBe(String(await lastSeq()));
      expect(ids(answer)).toEqual([`upsert issue ${created.id}`]);
      expect(answer.changes[0]).toMatchObject({
        row: { id: created.id, title: 'After', project_id: created.projectId },
      });
      expect(answer.purge).toEqual({ teams: [], projects: [] });
      expect(answer.bootstrap).toEqual({ workspace: false, teams: [], projects: [] });
    });

    it('returns no changes and the same cursor for the current cursor', async () => {
      const current = (await pullChanges(owner(), '0')).cursor;
      const again = await pullChanges(owner(), current);
      expect(again).toEqual({
        type: 'changes',
        cursor: current,
        purge: { teams: [], projects: [] },
        bootstrap: { workspace: false, teams: [], projects: [] },
        changes: [],
      });
    });

    it('sends a row in wire form: every column of the shared schema, timestamps with milliseconds, nothing else', async () => {
      const answer = await pullChanges(owner(), '0');
      const sent = answer.changes.find((entry) => entry.id === fixture.public.project.id);
      expect(sent).toMatchObject({ entity: 'project', op: 'upsert' });
      const row = sent?.op === 'upsert' ? (sent.row as Record<string, unknown>) : {};
      expect(Object.keys(row).sort()).toEqual(
        ['access', 'archived_at', 'created_at', 'id', 'name', 'prefix', 'team_id', 'updated_at', 'workspace_id'].sort(),
      );
      expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(row).not.toHaveProperty('next_issue_number');
    });

    it('collapses several changes of a row to its current row, at the place of its last change', async () => {
      const before = String(await lastSeq());
      const edited = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'First' });
      await record('issue', edited.id);
      const other = await createLabel(database.db, { workspaceId: workspaceId() });
      await record('label', other.id);
      await database.db.update(issue).set({ title: 'Second' }).where(eq(issue.id, edited.id));
      await record('issue', edited.id);

      const answer = await pullChanges(owner(), before);
      expect(ids(answer)).toEqual([`upsert label ${other.id}`, `upsert issue ${edited.id}`]);
      expect(answer.changes[1]).toMatchObject({ row: { title: 'Second' } });
    });

    it('sends a delete when the last change is one', async () => {
      const target = await createComment(database.db, { issueId: fixture.public.issue.id });
      await record('comment', target.id);
      const before = String(await lastSeq());
      await database.db.update(comment).set({ body: 'Edited' }).where(eq(comment.id, target.id));
      await record('comment', target.id);
      await database.db.transaction(async (tx) => {
        const removed = await tx.delete(comment).where(eq(comment.id, target.id)).returning();
        await changes.delete(tx, 'comment', removed);
      });

      expect(ids(await pullChanges(owner(), before))).toEqual([`delete comment ${target.id}`]);
    });

    it.each([
      ['not a number', 'abc', 'cursor_invalid'],
      ['negative', '-1', 'cursor_invalid'],
      ['a leading zero', '01', 'cursor_invalid'],
      ['beyond a safe integer', '9007199254740993', 'cursor_invalid'],
      ['ahead of the log', '999999', 'cursor_ahead'],
    ])('answers reset for a cursor that is %s', async (_name, cursor, reason) => {
      expect(await pull(owner(), cursor)).toEqual({ type: 'reset', reason });
    });

    // In a workspace of its own: a log that disagrees with the tables answers every later pull from before it reset.
    it('answers reset when the log and the tables disagree, never a guess', async () => {
      const { userId, workspaceId: own } = await createWorkspaceMember(database.db, { role: 'owner' });
      const ownTeam = await createTeam(database.db, { workspaceId: own });
      const [first, second] = [
        await createProject(database.db, { teamId: ownTeam.id }),
        await createProject(database.db, { teamId: ownTeam.id }),
      ];

      // Moved without its changes: the row's scope is not the one of its last change.
      const moved = await createIssue(database.db, { projectId: first?.id });
      await record('issue', moved.id);
      await database.db.execute(sql`update ${issue} set project_id = ${second?.id} where ${issue.id} = ${moved.id}`);
      expect(await pull(userId, '0', own)).toEqual({ type: 'reset', reason: 'inconsistent' });

      // Deleted without its change: the log still says the row exists.
      const gone = await createLabel(database.db, { workspaceId: own });
      const before = String(await lastSeq(own));
      await record('label', gone.id);
      await database.db.execute(sql`delete from ${label} where ${label.id} = ${gone.id}`);
      expect(await pull(userId, before, own)).toEqual({ type: 'reset', reason: 'inconsistent' });
    });
  });

  describe('visibility at pull time', () => {
    it('never sends a row from a project the person cannot see (leak test)', async () => {
      await expectNoLeak(fixture, (viewer) => send(viewer.actor.userId, pullBody('0', viewer.actor.workspaceId)));
    });

    it('answers 404 to someone who is not a current member, like a workspace that does not exist', async () => {
      const removed = fixture.viewers.removedMember.actor.userId;
      const response = await send(removed, pullBody('0'));
      expect(response.status).toBe(404);
      expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
      const missing = await send(owner(), pullBody('0', '01939000-0000-7000-8000-00000000ffff'));
      expect(missing.status).toBe(404);
    });

    it('sends a delete, not the row, when an issue moved to a project the person cannot see', async () => {
      const hidden = await createProject(database.db, { teamId: fixture.team.id, access: 'private' });
      const moving = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Moving away' });
      const note = await createComment(database.db, { issueId: moving.id, body: 'A note that must not follow' });
      const before = String(await lastSeq());
      await record('issue', moving.id);
      await record('comment', note.id);
      await database.db.transaction(async (tx) => {
        await tx.update(issue).set({ projectId: hidden.id }).where(eq(issue.id, moving.id));
        await changes.issueMoved(tx, { issueId: moving.id, fromProjectId: fixture.public.project.id });
      });

      const answer = await pullChanges(inTeam(), before);
      // The comment's last visible change is an upsert under the old project; its row is now in the hidden one.
      expect(ids(answer)).toEqual(expect.arrayContaining([`delete issue ${moving.id}`, `delete comment ${note.id}`]));
      expect(answer.changes.every((entry) => entry.op === 'delete')).toBe(true);
      expect(JSON.stringify(answer)).not.toContain('A note that must not follow');
      expect(JSON.stringify(answer)).not.toContain(hidden.id);

      // The owner sees both projects: the issue and its comment under the new one.
      const owners = await pullChanges(owner(), before);
      expect(ids(owners)).toEqual(expect.arrayContaining([`upsert issue ${moving.id}`, `upsert comment ${note.id}`]));
      expect(owners.changes.find((entry) => entry.id === moving.id)).toMatchObject({ row: { project_id: hidden.id } });
    });

    it('filters by visibility now, not when the change was written', async () => {
      const opened = await createProject(database.db, { teamId: fixture.team.id, access: 'private' });
      const inside = await createIssue(database.db, { projectId: opened.id, title: 'Behind the door' });
      const before = String(await lastSeq());
      await record('issue', inside.id);
      expect(ids(await pullChanges(inTeam(), before))).toEqual([]);

      await database.db.execute(sql`update project set access = 'public' where id = ${opened.id}`);
      expect(ids(await pullChanges(inTeam(), before))).toEqual([`upsert issue ${inside.id}`]);
    });
  });

  describe('one snapshot', () => {
    it('reads visibility, rows and the cursor in one repeatable-read transaction, even with a write in between', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Before' });
      const before = String(await lastSeq());
      await record('issue', target.id);
      const cursorThen = String(await lastSeq());

      // Forced interleaving: after the pull has read its cursor, another transaction changes the row, logs it and
      // commits, before the pull reads the changes and rows.
      const service = app.get(PullService);
      const internals = service as unknown as { incrementalChanges: (...args: unknown[]) => Promise<unknown> };
      const original = internals.incrementalChanges.bind(service);
      vi.spyOn(internals, 'incrementalChanges').mockImplementationOnce(async (...args: unknown[]) => {
        await database.db.update(issue).set({ title: 'After' }).where(eq(issue.id, target.id));
        await record('issue', target.id);
        return original(...args);
      });

      const answer = await pullChanges(owner(), before);
      expect(answer.cursor).toBe(cursorThen);
      expect(answer.changes).toEqual([
        expect.objectContaining({ id: target.id, row: expect.objectContaining({ title: 'Before' }) }),
      ]);

      // The next pull, from that cursor, gets the write.
      const next = await pullChanges(owner(), answer.cursor);
      expect(next.cursor).toBe(String(await lastSeq()));
      expect(next.changes).toEqual([
        expect.objectContaining({ id: target.id, row: expect.objectContaining({ title: 'After' }) }),
      ]);
    });
  });

  describe('every request', () => {
    it('answers upgrade_required to an old protocol version and 503 to a newer one', async () => {
      const old = await send(owner(), { ...pullBody('0'), protocol_version: 0, unknown: 'ignored' });
      expect(old.status).toBe(200);
      expect(old.body).toEqual({ type: 'upgrade_required', min_protocol_version: 1 });
      expect((await send(owner(), { ...pullBody('0'), protocol_version: 2 })).status).toBe(503);
    });

    it('answers 401 without a session and 400 to a body that is not a pull request', async () => {
      expect((await send(null, pullBody('0'))).status).toBe(401);
      const extra = await send(owner(), { ...pullBody('0'), extra: true });
      expect(extra.status).toBe(400);
      expect(apiErrorSchema.parse(extra.body).code).toBe('validation_failed');
      const heldWithoutCursor = await send(owner(), {
        ...pullBody(null),
        held: { teams: [], projects: [fixture.public.project.id] },
      });
      expect(heldWithoutCursor.status).toBe(400);
    });

    it('is in the OpenAPI contract with its request and response', () => {
      const operation = openApiDocument(app).paths['/api/sync/pull']?.post;
      expect(operation?.requestBody).toMatchObject({
        content: { 'application/json': { schema: { $ref: '#/components/schemas/SyncPullRequest' } } },
      });
      expect(operation?.responses['200']).toMatchObject({
        content: { 'application/json': { schema: { $ref: '#/components/schemas/SyncPullResponse' } } },
      });
    });
  });
});
