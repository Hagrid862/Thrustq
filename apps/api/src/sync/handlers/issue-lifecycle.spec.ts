import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  issuePageSchema,
  type MutationEnvelope,
  type MutationResultEntry,
  pushResponseSchema,
  trashPageSchema,
} from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import {
  activityEvent,
  change,
  issue,
  project as projectTable,
  team,
  workspaceCounter,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createProject } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// Delete and restore, archive, and the team's lifecycle settings (#697), through the real endpoints. Who may do it to
// what is in the leak suite; the rows a local copy keeps are in the property tests and in vector 33.

let counter = 0;
const uuid7 = () => `0193f900-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('the lifecycle of an issue', () => {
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
  const member = () => fixture.viewers.teamMember.actor.userId;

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
  const on = (name: 'delete' | 'restore' | 'archive' | 'unarchive', issueId: string, userId = member()) =>
    run(userId, `issue.${name}`, { issue_id: issueId });

  const publicIssue = (overrides: Parameters<typeof createIssue>[1] = {}) =>
    createIssue(database.db, { projectId: fixture.public.project.id, ...overrides });
  const row = async (id: string) => {
    const [found] = await database.db.select().from(issue).where(eq(issue.id, id));
    if (!found) throw new Error(`no issue ${id}`);
    return found;
  };
  const kinds = async (issueId: string) =>
    (
      await database.db
        .select({ kind: activityEvent.kind })
        .from(activityEvent)
        .where(eq(activityEvent.issueId, issueId))
        .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id))
    ).map((event) => event.kind);
  const lastOp = async (entityId: string) =>
    (
      await database.db
        .select({ op: change.op })
        .from(change)
        .where(and(eq(change.entity, 'issue'), eq(change.entityId, entityId)))
        .orderBy(asc(change.seq))
    ).at(-1)?.op;
  const lastSeq = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())))[0]
      ?.lastSeq;

  const get = async (path: string, userId = member()) =>
    (await request(app.getHttpServer()).get(path).set(TEST_USER_HEADER, userId).expect(200)).body;
  const trash = async (query = '') =>
    trashPageSchema.parse(await get(`/api/workspaces/${workspaceId()}/trash${query}`));
  const listed = async (query = '') =>
    issuePageSchema
      .parse(await get(`/api/workspaces/${workspaceId()}/issues?limit=100${query}`))
      .items.map((item) => item.id);

  it('puts an issue in the trash: out of the list, in the trash with who and until when, and nothing changes it', async () => {
    const target = await publicIssue();
    expect(await on('delete', target.id)).toMatchObject({ status: 'applied' });

    expect(await row(target.id)).toMatchObject({ deletedBy: member() });
    expect(await lastOp(target.id)).toBe('delete');
    expect(await kinds(target.id)).toContain('deleted');
    expect(await listed('&include_archived=true')).not.toContain(target.id);
    const entry = (await trash()).items.find((item) => item.id === target.id);
    expect(entry?.deleted_by?.id).toBe(member());
    const kept = Date.parse(entry?.purge_at ?? '') - Date.parse(entry?.deleted_at ?? '');
    expect(kept).toBe(30 * 86_400_000);
    await request(app.getHttpServer()).get(`/api/issues/${target.id}`).set(TEST_USER_HEADER, member()).expect(404);

    for (const [name, args] of [
      ['issue.set_title', { issue_id: target.id, title: 'changed' }],
      ['issue.set_milestone', { issue_id: target.id, milestone_id: null }],
      ['issue.archive', { issue_id: target.id }],
      ['comment.create', { id: uuid7(), issue_id: target.id, body: 'late' }],
    ] as const) {
      expect(await run(member(), name, args), name).toMatchObject({ status: 'rejected', code: 'not_found' });
    }
  });

  it('writes nothing for a delete of a deleted issue, or a restore of one that is not', async () => {
    const target = await publicIssue();
    await on('delete', target.id);
    const seq = await lastSeq();
    expect(await on('delete', target.id)).toMatchObject({ status: 'applied' });
    expect(await lastSeq()).toBe(seq);
    await on('restore', target.id);
    const after = await lastSeq();
    expect(await on('restore', target.id)).toMatchObject({ status: 'applied' });
    expect(await lastSeq()).toBe(after);
  });

  it('leaves the sub-issues of a deleted issue on their own, and links them again when it comes back', async () => {
    const parent = await publicIssue();
    const child = await publicIssue({ parentId: parent.id });
    await on('delete', parent.id);
    expect(await row(child.id)).toMatchObject({ parentId: null, detachedParentId: parent.id, deletedAt: null });
    expect(await lastOp(child.id)).toBe('upsert');

    expect(await on('restore', parent.id)).toMatchObject({ status: 'applied' });
    expect(await row(child.id)).toMatchObject({ parentId: parent.id, detachedParentId: null });
    expect(await kinds(parent.id)).toContain('restored');
    expect(await lastOp(parent.id)).toBe('upsert');
  });

  it('links no sub-issue again that was moved away, and back, since its parent was deleted', async () => {
    const parent = await publicIssue();
    const child = await publicIssue({ parentId: parent.id });
    const other = await createProject(database.db, { workspaceId: workspaceId(), teamId: fixture.team.id });
    await on('delete', parent.id);
    for (const projectId of [other.id, fixture.public.project.id]) {
      expect(await run(member(), 'issue.move', { issue_id: child.id, project_id: projectId })).toMatchObject({
        status: 'applied',
      });
    }
    await on('restore', parent.id);
    expect((await row(child.id)).parentId).toBeNull();
  });

  it('takes no favorite of an issue in the trash', async () => {
    const gone = await publicIssue();
    await on('delete', gone.id);
    expect(await run(member(), 'favorite.add', { kind: 'issue', target_id: gone.id })).toMatchObject({
      status: 'rejected',
      code: 'not_found',
    });
  });

  it('leaves a sub-issue where a person put it since its parent was deleted', async () => {
    const parent = await publicIssue();
    const child = await publicIssue({ parentId: parent.id });
    const other = await publicIssue();
    await on('delete', parent.id);
    await run(member(), 'issue.set_parent', { issue_id: child.id, parent_id: other.id });
    await on('restore', parent.id);
    expect((await row(child.id)).parentId).toBe(other.id);
  });

  it('archives and takes out again: hidden from the list unless asked for, and reopening takes it out too', async () => {
    const target = await publicIssue({ status: 'done' });
    expect(await on('archive', target.id)).toMatchObject({ status: 'applied' });
    expect((await row(target.id)).archivedAt).not.toBeNull();
    expect(await listed()).not.toContain(target.id);
    expect(await listed('&include_archived=true')).toContain(target.id);

    const seq = await lastSeq();
    await on('archive', target.id);
    expect(await lastSeq()).toBe(seq);

    expect(await on('unarchive', target.id)).toMatchObject({ status: 'applied' });
    expect((await row(target.id)).archivedAt).toBeNull();

    await on('archive', target.id);
    await run(member(), 'issue.set_status', { issue_id: target.id, status: 'todo' });
    expect((await row(target.id)).archivedAt).toBeNull();
    expect((await kinds(target.id)).slice(-2).sort()).toEqual(['status_changed', 'unarchived']);
  });

  it('refuses all four in an archived project', async () => {
    const project = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
    const target = await createIssue(database.db, { projectId: project.id });
    for (const name of ['delete', 'restore', 'archive', 'unarchive'] as const) {
      expect(await on(name, target.id), name).toMatchObject({ status: 'rejected', code: 'archived' });
    }
  });

  it('empties the trash early for an owner, the named issues or everything, and no archived project', async () => {
    const purge = (userId: string, body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/workspaces/${workspaceId()}/trash/purge`)
        .set(TEST_USER_HEADER, userId)
        .send(body);
    const [first, second, live] = [await publicIssue(), await publicIssue(), await publicIssue()];
    await on('delete', first.id);
    await on('delete', second.id);
    const frozen = await createProject(database.db, { teamId: fixture.team.id });
    const kept = await createIssue(database.db, { projectId: frozen.id });
    await on('delete', kept.id);
    await database.db.update(projectTable).set({ archivedAt: new Date() }).where(eq(projectTable.id, frozen.id));

    // A deleted issue of another workspace: neither naming it nor emptying this trash reaches it.
    const elsewhere = await createIssue(database.db, { projectId: (await createProject(database.db)).id });
    await database.db.update(issue).set({ deletedAt: new Date() }).where(eq(issue.id, elsewhere.id));

    await purge(member(), { issue_ids: [first.id] }).expect(403);
    const one = await purge(owner(), { issue_ids: [first.id, live.id, kept.id, elsewhere.id] }).expect(200);
    expect(one.body).toEqual({ purged: [first.id], more: false });

    const rest = await purge(owner(), {}).expect(200);
    expect(rest.body.purged).toContain(second.id);
    expect(rest.body.purged).not.toContain(kept.id);
    const left = await database.db.select({ id: issue.id }).from(issue);
    const ids = left.map((found) => found.id);
    expect(ids).toEqual(expect.arrayContaining([live.id, kept.id, elsewhere.id]));
    expect(ids).not.toContain(first.id);
    expect(ids).not.toContain(second.id);
  });

  it('keeps the lifecycle settings of a team off until an owner turns them on', async () => {
    const settings = async () => (await database.db.select().from(team).where(eq(team.id, fixture.team.id)))[0];
    expect(await settings()).toMatchObject({ autoCloseMonths: null, autoArchiveMonths: null });
    const set = (userId: string, args: Record<string, unknown>) =>
      run(userId, 'team.set_lifecycle_settings', { team_id: fixture.team.id, ...args });

    expect(await set(member(), { auto_close_months: 3 })).toMatchObject({ code: 'forbidden' });
    expect(await set(owner(), { auto_close_months: 2 })).toMatchObject({ code: 'validation_failed' });
    expect(await set(owner(), { auto_close_months: 3 })).toMatchObject({ status: 'applied' });
    expect(await settings()).toMatchObject({
      autoCloseMonths: 3,
      autoArchiveMonths: null,
      lifecycleSettingsBy: owner(),
    });

    const seq = await lastSeq();
    expect(await set(owner(), { auto_close_months: 3 })).toMatchObject({ status: 'applied' });
    expect(await lastSeq()).toBe(seq);
    await set(owner(), { auto_close_months: null });
    expect((await settings())?.autoCloseMonths).toBeNull();
  });
});
