import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  DOCUMENT_MAX_DEPTH,
  DOCUMENT_TRASH_DAYS,
  type MutationEnvelope,
  type MutationResultEntry,
  pushResponseSchema,
} from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CLOCK } from '../../common/clock.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { attachment, change, document, documentComment, documentVersion, favorite } from '../../database/schema.js';
import { runIssueLifecycle } from '../../jobs/issue-lifecycle.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createPinnedClock } from '../../test/fixed-clock.js';

// The `document.*` and `document_comment.*` mutations (#710) through the real endpoint: that an edit never writes over
// another unseen, the tree, the trash, the history and who may do what. Who receives a row is in the leak suite and
// `change-scope.spec.ts`; the files and the history's routes are in `leak-suite/rest-paths.spec.ts`.

let counter = 0;
const uuid7 = () => `0193fc00-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('documents', () => {
  const database = setupTestDatabase();
  const clock = createPinnedClock();
  let app: INestApplication;

  beforeAll(async () => {
    clock.pin('2027-03-10');
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  async function world() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const { id: teamId } = await createTeam(database.db, { workspaceId });
    const member = (await createTeamMember(database.db, { teamId })).userId;
    const outsider = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    const project = (await createProject(database.db, { workspaceId, teamId })).id;
    const archived = (await createProject(database.db, { workspaceId, teamId, archivedAt: new Date() })).id;
    return { workspaceId, owner, teamId, member, outsider, project, archived };
  }
  type World = Awaited<ReturnType<typeof world>>;

  async function run(
    w: World,
    userId: string,
    name: string,
    args: Record<string, unknown>,
    clientId: string = uuid7(),
  ): Promise<MutationResultEntry> {
    const mutations = [{ mutation_id: uuid7(), name, args }] as MutationEnvelope[];
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: w.workspaceId, client_id: clientId, mutations })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    const [result] = parsed.results;
    if (!result) throw new Error('expected one result');
    return result;
  }

  const applied = (result: MutationResultEntry) =>
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'applied' });
  const rejected = (result: MutationResultEntry, code: string) =>
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'rejected', code });

  const rowOf = async (id: string) => (await database.db.select().from(document).where(eq(document.id, id)))[0];
  const versionsOf = (id: string) =>
    database.db
      .select()
      .from(documentVersion)
      .where(eq(documentVersion.documentId, id))
      .orderBy(asc(documentVersion.createdAt), asc(documentVersion.id));
  const lastChange = async (entityId: string) =>
    (await database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq))).at(-1);

  /** A document made by `userId`, of the workspace unless `args` say otherwise. */
  async function create(w: World, userId: string, args: Record<string, unknown> = {}) {
    const id = uuid7();
    applied(await run(w, userId, 'document.create', { id, title: 'Plan', content: 'one', ...args }));
    return id;
  }

  it('never writes over a text or a title the person has not seen', async () => {
    const w = await world();
    const id = await create(w, w.owner);
    const first = await run(w, w.owner, 'document.set_content', { document_id: id, content: 'two', base_version: 0 });
    expect(first).toMatchObject({ status: 'applied', result: { content_version: 1 } });

    // Somebody who still had the first text: refused, whatever they send, and nothing is written.
    for (const content of ['three', 'two']) {
      const stale = await run(w, w.member, 'document.set_content', { document_id: id, content, base_version: 0 });
      expect(stale).toMatchObject({ code: 'description_conflict', details: { current_version: 1 } });
    }
    expect(await rowOf(id)).toMatchObject({ content: 'two', contentVersion: 1, updatedBy: w.owner });

    applied(await run(w, w.owner, 'document.set_title', { document_id: id, title: 'Plan B', base_title: 'Plan' }));
    rejected(
      await run(w, w.member, 'document.set_title', { document_id: id, title: 'Plan C', base_title: 'Plan' }),
      'description_conflict',
    );
    // The title it has is a no-op, whatever it was renamed from.
    applied(await run(w, w.member, 'document.set_title', { document_id: id, title: 'Plan B', base_title: 'Plan' }));
    expect((await rowOf(id))?.title).toBe('Plan B');
  });

  it('keeps a history: one version for a stretch of typing, another for another person or a text that shrinks', async () => {
    const w = await world();
    const id = uuid7();
    const device = uuid7();
    const long = 'x'.repeat(1000);
    applied(await run(w, w.owner, 'document.create', { id, title: 'Plan', content: long }, device));
    const set = async (userId: string, content: string, extra: Record<string, unknown> = {}, from = device) => {
      const base = (await rowOf(id))?.contentVersion;
      applied(
        await run(w, userId, 'document.set_content', { document_id: id, content, base_version: base, ...extra }, from),
      );
    };

    await set(w.owner, `${long} more`);
    expect((await versionsOf(id)).map((row) => row.content)).toEqual([`${long} more`]);
    // Much of the text dropped: what was there stays in the history.
    await set(w.owner, 'short');
    // Another person, then another device of the first: each their own.
    await set(w.member, 'theirs', {}, uuid7());
    await set(w.owner, 'mine again', {}, uuid7());
    // Asked for, for "use mine" and for bringing a version back.
    await set(w.owner, 'put back', { new_version: true });
    expect((await versionsOf(id)).map((row) => row.content)).toEqual([
      `${long} more`,
      'short',
      'theirs',
      'mine again',
      'put back',
    ]);
  });

  it('nests in one place only, without loops and no deeper than the limit', async () => {
    const w = await world();
    const root = await create(w, w.owner);
    let deepest = root;
    for (let level = 2; level <= DOCUMENT_MAX_DEPTH; level++)
      deepest = await create(w, w.owner, { parent_id: deepest });
    rejected(
      await run(w, w.owner, 'document.create', { id: uuid7(), title: 'Too deep', parent_id: deepest }),
      'invalid_parent',
    );
    rejected(
      await run(w, w.owner, 'document.create', { id: uuid7(), title: 'Elsewhere', team_id: w.teamId, parent_id: root }),
      'invalid_parent',
    );
    const move = (documentId: string, parentId: string | null, place: Record<string, unknown> = {}) =>
      run(w, w.owner, 'document.move', {
        document_id: documentId,
        team_id: null,
        project_id: null,
        parent_id: parentId,
        ...place,
      });
    rejected(await move(root, root), 'invalid_parent');
    rejected(await move(root, deepest), 'invalid_parent');
    const other = await create(w, w.owner);
    // The whole tree under the root would pass the limit.
    rejected(await move(root, other), 'invalid_parent');
    applied(await move(deepest, other));
    expect((await rowOf(deepest))?.parentId).toBe(other);
  });

  it('moves a tree and its comments, and tells who saw the old place that they are gone', async () => {
    const w = await world();
    const root = await create(w, w.owner);
    const child = await create(w, w.owner, { parent_id: root });
    const commentId = uuid7();
    applied(await run(w, w.owner, 'document_comment.create', { id: commentId, document_id: child, body: 'note' }));

    applied(
      await run(w, w.owner, 'document.move', {
        document_id: root,
        team_id: null,
        project_id: w.project,
        parent_id: null,
      }),
    );
    expect(await rowOf(child)).toMatchObject({ projectId: w.project, parentId: root });
    for (const id of [root, child, commentId]) {
      const written = await database.db.select().from(change).where(eq(change.entityId, id)).orderBy(asc(change.seq));
      expect(written.slice(-2).map((row) => [row.op, row.projectId])).toEqual([
        ['delete', null],
        ['upsert', w.project],
      ]);
    }
  });

  it('puts a document and what is under it in the trash, and brings them back together', async () => {
    const w = await world();
    const parent = await create(w, w.owner, { team_id: w.teamId });
    const root = await create(w, w.owner, { team_id: w.teamId, parent_id: parent });
    const child = await create(w, w.owner, { team_id: w.teamId, parent_id: root });

    applied(await run(w, w.member, 'document.delete', { document_id: root }));
    applied(await run(w, w.member, 'document.delete', { document_id: root }));
    expect(await lastChange(child)).toMatchObject({ op: 'delete' });
    rejected(
      await run(w, w.member, 'document.set_content', { document_id: child, content: 'x', base_version: 0 }),
      'not_found',
    );
    // Only the document whose deletion it was.
    rejected(await run(w, w.member, 'document.restore', { document_id: child }), 'not_found');

    // The parent goes too; restoring the first deletion then brings it back to the top.
    applied(await run(w, w.member, 'document.delete', { document_id: parent }));
    applied(await run(w, w.member, 'document.restore', { document_id: root }));
    expect(await rowOf(root)).toMatchObject({ deletedAt: null, parentId: null });
    expect(await rowOf(child)).toMatchObject({ deletedAt: null, parentId: root });
    expect((await rowOf(parent))?.deletedAt).not.toBeNull();
    expect(await lastChange(child)).toMatchObject({ op: 'upsert' });
  });

  it('purges the trash after its days, with the comments, the history, the files and the favorites', async () => {
    const w = await world();
    const id = await create(w, w.owner);
    applied(await run(w, w.owner, 'document_comment.create', { id: uuid7(), document_id: id, body: 'note' }));
    applied(await run(w, w.member, 'favorite.add', { kind: 'document', target_id: id }));
    await database.db.insert(attachment).values({
      id: randomUUID(),
      workspaceId: w.workspaceId,
      documentId: id,
      uploaderId: w.owner,
      name: 'a.txt',
      contentType: 'application/octet-stream',
      size: 1,
      storage: 'database',
    });
    applied(await run(w, w.owner, 'document.delete', { document_id: id }));
    const after = (days: number) => new Date(clock.now().getTime() + days * 86_400_000);

    await runIssueLifecycle(database.db, after(DOCUMENT_TRASH_DAYS - 1));
    expect(await rowOf(id)).toBeDefined();
    await runIssueLifecycle(database.db, after(DOCUMENT_TRASH_DAYS + 1));
    expect(await rowOf(id)).toBeUndefined();
    for (const rows of [
      await database.db.select().from(documentComment).where(eq(documentComment.documentId, id)),
      await versionsOf(id),
      await database.db.select().from(attachment).where(eq(attachment.documentId, id)),
      await database.db.select().from(favorite).where(eq(favorite.targetId, id)),
    ]) {
      expect(rows).toEqual([]);
    }
  });

  it('claims a file uploaded to the workspace for the document whose text links to it', async () => {
    const w = await world();
    const [file] = await database.db
      .insert(attachment)
      .values({
        id: randomUUID(),
        workspaceId: w.workspaceId,
        uploaderId: w.owner,
        name: 'a.txt',
        contentType: 'application/octet-stream',
        size: 1,
        storage: 'database',
      })
      .returning();
    const link = `[a](/api/attachments/${file?.id})`;
    // Somebody else's text takes nothing of the uploader's.
    const other = await create(w, w.member, { content: link });
    const own = await create(w, w.owner);
    applied(await run(w, w.owner, 'document.set_content', { document_id: own, content: link, base_version: 0 }));
    const [row] = await database.db
      .select()
      .from(attachment)
      .where(and(eq(attachment.id, file?.id ?? ''), eq(attachment.documentId, own)));
    expect(row, `not claimed by ${other}`).toBeDefined();
  });

  it('is for who sees the place, and read only in an archived project', async () => {
    const w = await world();
    for (const place of [{ team_id: w.teamId }, { project_id: w.project }]) {
      rejected(await run(w, w.outsider, 'document.create', { id: uuid7(), title: 'x', ...place }), 'not_found');
      const id = await create(w, w.member, place);
      rejected(await run(w, w.outsider, 'document.delete', { document_id: id }), 'not_found');
      rejected(await run(w, w.outsider, 'favorite.add', { kind: 'document', target_id: id }), 'not_found');
    }
    rejected(await run(w, w.owner, 'document.create', { id: uuid7(), title: 'x', project_id: w.archived }), 'archived');
    rejected(
      await run(w, w.owner, 'document.create', {
        id: uuid7(),
        title: 'x',
        team_id: w.teamId,
        project_id: w.project,
      }),
      'validation_failed',
    );
    const id = await create(w, w.owner);
    rejected(await run(w, w.owner, 'document.create', { id, title: 'again' }), 'id_conflict');
  });

  it('brings a sub-document back to the top when its parent has since moved too deep', async () => {
    const w = await world();
    const moved = await create(w, w.owner);
    let deletedTip = moved;
    for (let level = 0; level < 3; level++) deletedTip = await create(w, w.owner, { parent_id: deletedTip });
    const first = (await database.db.select().from(document).where(eq(document.parentId, moved)))[0]?.id as string;
    applied(await run(w, w.owner, 'document.delete', { document_id: first }));

    let deepest = await create(w, w.owner);
    for (let level = 2; level < DOCUMENT_MAX_DEPTH; level++) deepest = await create(w, w.owner, { parent_id: deepest });
    const top = async (id: string): Promise<string> => {
      const parentId = (await rowOf(id))?.parentId;
      return parentId ? top(parentId) : id;
    };
    const root = await top(deepest);
    const move = (documentId: string, place: Record<string, unknown>) =>
      run(w, w.owner, 'document.move', { document_id: documentId, team_id: null, project_id: null, ...place });
    // Only what is deleted would pass the limit, so the move itself goes through.
    applied(await move(moved, { parent_id: deepest }));
    // Another move of the whole tree still takes the deleted ones past the limit with it.
    applied(await move(root, { project_id: w.project, parent_id: null }));
    expect((await rowOf(deletedTip))?.projectId).toBe(w.project);

    applied(await run(w, w.owner, 'document.restore', { document_id: first }));
    expect(await rowOf(first)).toMatchObject({ deletedAt: null, parentId: null, projectId: w.project });
    expect(await rowOf(deletedTip)).toMatchObject({ deletedAt: null, projectId: w.project });
  });

  it('gives saves made far apart offline a version each, also when they arrive together', async () => {
    const w = await world();
    const device = uuid7();
    const madeAt = (iso: string) =>
      `${Date.parse(iso)
        .toString(16)
        .padStart(12, '0')
        .replace(/^(.{8})/, '$1-')}-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;
    const id = uuid7();
    const push = async (name: string, args: Record<string, unknown>, at: string) => {
      const mutations = [{ mutation_id: madeAt(at), name, args }] as MutationEnvelope[];
      const response = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, w.owner)
        .send({ protocol_version: 1, workspace_id: w.workspaceId, client_id: device, mutations })
        .expect(200);
      expect(response.body.results[0]).toMatchObject({ status: 'applied' });
    };
    await push('document.create', { id, title: 'Plan', content: 'morning' }, '2027-03-09T09:00:00Z');
    const set = (content: string, base: number, at: string) =>
      push('document.set_content', { document_id: id, content, base_version: base }, at);
    await set('evening', 0, '2027-03-09T17:00:00Z');
    await set('evening, more', 1, '2027-03-09T17:05:00Z');
    expect((await versionsOf(id)).map((row) => row.content)).toEqual(['morning', 'evening, more']);
  });

  it('keeps the icon and the reactions of a document, without counting them as an edit', async () => {
    const w = await world();
    const id = await create(w, w.owner, { project_id: w.project });
    const before = await rowOf(id);
    applied(await run(w, w.member, 'document.set_appearance', { document_id: id, icon: 'rocket' }));
    applied(await run(w, w.member, 'document.set_appearance', { document_id: id, color: 'red' }));
    for (const userId of [w.owner, w.member, w.owner]) {
      applied(await run(w, userId, 'document.react', { document_id: id, emoji: '🎉', reacted: true }));
    }
    applied(await run(w, w.owner, 'document.react', { document_id: id, emoji: '🎉', reacted: false }));
    expect(await rowOf(id)).toMatchObject({
      icon: 'rocket',
      color: 'red',
      reactions: [{ emoji: '🎉', user_id: w.member }],
      updatedBy: w.owner,
      updatedAt: before?.updatedAt,
      contentVersion: 0,
    });
    expect(await versionsOf(id)).toHaveLength(1);

    applied(await run(w, w.member, 'document.set_appearance', { document_id: id, icon: null }));
    expect(await rowOf(id)).toMatchObject({ icon: null, color: 'red' });

    applied(await run(w, w.owner, 'document.delete', { document_id: id }));
    for (const [name, args] of [
      ['document.set_appearance', { icon: 'bug' }],
      ['document.react', { emoji: '👍', reacted: true }],
    ] as const) {
      rejected(await run(w, w.owner, name, { document_id: id, ...args }), 'not_found');
    }
  });

  it('keeps comments by their authors: threads one level, resolved by anyone, reactions per person', async () => {
    const w = await world();
    const id = await create(w, w.owner);
    const [first, reply] = [uuid7(), uuid7()];
    applied(await run(w, w.member, 'document_comment.create', { id: first, document_id: id, body: 'first' }));
    applied(
      await run(w, w.owner, 'document_comment.create', { id: reply, document_id: id, body: 'reply', parent_id: first }),
    );
    rejected(
      await run(w, w.owner, 'document_comment.create', { id: uuid7(), document_id: id, body: 'x', parent_id: reply }),
      'invalid_parent',
    );
    rejected(await run(w, w.owner, 'document_comment.edit', { document_comment_id: first, body: 'x' }), 'forbidden');
    rejected(await run(w, w.owner, 'document_comment.delete', { document_comment_id: first }), 'forbidden');
    applied(await run(w, w.owner, 'document_comment.set_resolved', { document_comment_id: first, resolved: true }));
    rejected(
      await run(w, w.owner, 'document_comment.set_resolved', { document_comment_id: reply, resolved: true }),
      'invalid_parent',
    );
    for (const userId of [w.owner, w.member, w.owner]) {
      applied(
        await run(w, userId, 'document_comment.react', { document_comment_id: first, emoji: '👍', reacted: true }),
      );
    }
    const commentOf = async () =>
      (await database.db.select().from(documentComment).where(eq(documentComment.id, first)))[0];
    expect((await commentOf())?.reactions).toEqual([
      { emoji: '👍', user_id: w.owner },
      { emoji: '👍', user_id: w.member },
    ]);
    applied(
      await run(w, w.owner, 'document_comment.react', { document_comment_id: first, emoji: '👍', reacted: false }),
    );
    expect((await commentOf())?.reactions).toEqual([{ emoji: '👍', user_id: w.member }]);

    applied(await run(w, w.member, 'document_comment.delete', { document_comment_id: first }));
    applied(await run(w, w.member, 'document_comment.delete', { document_comment_id: first }));
    rejected(
      await run(w, w.member, 'document_comment.edit', { document_comment_id: first, body: 'x' }),
      'comment_deleted',
    );
    expect(await commentOf()).toMatchObject({ body: '', reactions: [] });
    expect(await lastChange(first)).toMatchObject({ op: 'delete' });
  });
});
