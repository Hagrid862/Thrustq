import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  DOCUMENT_TEMPLATE_LIMIT,
  DOCUMENT_TRASH_DAYS,
  formatMention,
  type MutationEnvelope,
  type MutationResultEntry,
  pushResponseSchema,
} from '@thrustq/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CLOCK } from '../../common/clock.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { change, documentTemplate, pageNotification, pageSubscription } from '../../database/schema.js';
import { purgeDocuments } from '../../document/document-purge.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createDocumentTemplate,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createPinnedClock } from '../../test/fixed-clock.js';

// Document templates, following a document and its notifications (#810) through the real endpoint. Who receives a row
// is in the leak suite and `change-scope.spec.ts`.

let counter = 0;
const uuid7 = () => `0193fd00-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('document templates and notifications', () => {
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
    const guest = (await createWorkspaceMember(database.db, { workspaceId, role: 'guest' })).userId;
    const project = (await createProject(database.db, { workspaceId, teamId, access: 'private' })).id;
    return { workspaceId, owner, teamId, member, outsider, guest, project };
  }
  type World = Awaited<ReturnType<typeof world>>;

  async function run(
    w: World,
    userId: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<MutationResultEntry> {
    const mutations = [{ mutation_id: uuid7(), name, args }] as MutationEnvelope[];
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: w.workspaceId, client_id: uuid7(), mutations })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    const [result] = parsed.results;
    if (!result) throw new Error('expected one result');
    return result;
  }

  async function applied(w: World, userId: string, name: string, args: Record<string, unknown>) {
    const result = await run(w, userId, name, args);
    expect(result, `${name} ${JSON.stringify(result)}`).toMatchObject({ status: 'applied' });
  }

  async function refused(w: World, userId: string, name: string, args: Record<string, unknown>, code: string) {
    expect(await run(w, userId, name, args), name).toMatchObject({ status: 'rejected', code });
  }

  async function newDocument(w: World, userId: string, args: Record<string, unknown> = {}) {
    const id = uuid7();
    await applied(w, userId, 'document.create', { id, title: 'Plan', ...args });
    return id;
  }

  /** Who got which notification about the document, oldest first. */
  async function told(documentId: string) {
    const rows = await database.db
      .select({ userId: pageNotification.userId, type: pageNotification.type, data: pageNotification.data })
      .from(pageNotification)
      .where(eq(pageNotification.documentId, documentId))
      .orderBy(asc(pageNotification.createdAt), asc(pageNotification.id));
    return rows.map((row) => `${row.type}:${row.userId}`);
  }

  const followers = (documentId: string) =>
    database.db
      .select({ userId: pageSubscription.userId, subscribed: pageSubscription.subscribed })
      .from(pageSubscription)
      .where(eq(pageSubscription.documentId, documentId));

  const lastChange = async (entityId: string) => {
    const [row] = await database.db
      .select({ op: change.op, projectId: change.projectId, teamId: change.teamId, userId: change.userId })
      .from(change)
      .where(eq(change.entityId, entityId))
      .orderBy(desc(change.seq))
      .limit(1);
    return row;
  };

  const comment = (documentId: string, body: string, extra: Record<string, unknown> = {}) => ({
    id: uuid7(),
    document_id: documentId,
    body,
    ...extra,
  });

  const template = { name: 'Meeting', title: 'Notes', content: '## Agenda', icon: null, color: null };

  describe('templates', () => {
    it('lets a team’s members keep its templates, and only admins the workspace’s', async () => {
      const w = await world();
      const id = uuid7();
      await applied(w, w.member, 'document_template.create', { ...template, id, team_id: w.teamId });
      await applied(w, w.member, 'document_template.update', { ...template, template_id: id, name: 'Weekly' });
      await refused(w, w.member, 'document_template.create', { ...template, id: uuid7(), team_id: null }, 'forbidden');
      const everyones = uuid7();
      await applied(w, w.owner, 'document_template.create', { ...template, id: everyones, team_id: null });
      await refused(w, w.member, 'document_template.delete', { template_id: everyones }, 'forbidden');
      await refused(w, w.guest, 'document_template.delete', { template_id: everyones }, 'not_found');
      await refused(w, w.outsider, 'document_template.delete', { template_id: id }, 'not_found');
      await applied(w, w.member, 'document_template.delete', { template_id: id });
      expect(await lastChange(id)).toMatchObject({ op: 'delete', teamId: w.teamId });
      await refused(w, w.member, 'document_template.delete', { template_id: id }, 'not_found');
    });

    it('writes no change for the values it has, and refuses a taken id', async () => {
      const w = await world();
      const id = uuid7();
      await applied(w, w.owner, 'document_template.create', { ...template, id, team_id: null });
      const count = async () => (await database.db.select().from(change).where(eq(change.entityId, id))).length;
      const before = await count();
      await applied(w, w.owner, 'document_template.update', { ...template, template_id: id });
      expect(await count()).toBe(before);
      await refused(w, w.owner, 'document_template.create', { ...template, id, team_id: null }, 'id_conflict');
    });

    it('holds no more than the limit', async () => {
      const w = await world();
      for (let n = 0; n < DOCUMENT_TEMPLATE_LIMIT; n++) {
        await createDocumentTemplate(database.db, { workspaceId: w.workspaceId, createdBy: w.owner });
      }
      const args = { ...template, id: uuid7(), team_id: null };
      await refused(w, w.owner, 'document_template.create', args, 'validation_failed');
      const held = await database.db
        .select({ id: documentTemplate.id })
        .from(documentTemplate)
        .where(and(eq(documentTemplate.workspaceId, w.workspaceId)));
      expect(held).toHaveLength(DOCUMENT_TEMPLATE_LIMIT);
    });

    it('lets only one of two creates at once take the last place', async () => {
      const w = await world();
      for (let n = 0; n < DOCUMENT_TEMPLATE_LIMIT - 1; n++) {
        await createDocumentTemplate(database.db, { workspaceId: w.workspaceId, createdBy: w.owner });
      }
      const create = () => run(w, w.owner, 'document_template.create', { ...template, id: uuid7(), team_id: null });
      const results = await Promise.all([create(), create()]);
      expect(results.map((result) => result.status).sort()).toEqual(['applied', 'rejected']);
    });
  });

  describe('notifications', () => {
    it('tells the creator and whoever commented, not the person who wrote', async () => {
      const w = await world();
      const id = await newDocument(w, w.owner);
      const first = comment(id, 'One');
      await applied(w, w.member, 'document_comment.create', first);
      expect(await told(id)).toEqual([`commented:${w.owner}`]);
      await applied(w, w.owner, 'document_comment.create', comment(id, 'Two', { parent_id: first.id }));
      expect(await told(id)).toEqual([`commented:${w.owner}`, `commented:${w.member}`]);
    });

    it('stops at an unsubscribe and starts again at a subscribe', async () => {
      const w = await world();
      const id = await newDocument(w, w.owner);
      await applied(w, w.owner, 'document.unsubscribe', { document_id: id });
      await applied(w, w.member, 'document_comment.create', comment(id, 'One'));
      expect(await told(id)).toEqual([]);
      await applied(w, w.outsider, 'document.subscribe', { document_id: id });
      await applied(w, w.member, 'document_comment.create', comment(id, 'Two'));
      expect(await told(id)).toEqual([`commented:${w.outsider}`]);
    });

    it('tells a person newly mentioned once, subscribes them, and nobody who can’t see the document', async () => {
      const w = await world();
      // In the workspace: the guest sees nothing of it.
      const text = `For ${formatMention('a', w.member)} and ${formatMention('g', w.guest)}`;
      const id = await newDocument(w, w.owner, { content: text });
      expect(await told(id)).toEqual([`mentioned:${w.member}`]);
      expect(await followers(id)).toEqual([{ userId: w.member, subscribed: true }]);
      await applied(w, w.owner, 'document.set_content', {
        document_id: id,
        content: `${text} and ${formatMention('o', w.outsider)}`,
        base_version: 0,
      });
      expect(await told(id)).toEqual([`mentioned:${w.member}`, `mentioned:${w.outsider}`]);
    });

    it('tells a person a comment mentions that, and not also that there is a comment', async () => {
      const w = await world();
      const id = await newDocument(w, w.member);
      const written = comment(id, `Look ${formatMention('m', w.member)}`);
      await applied(w, w.owner, 'document_comment.create', written);
      expect(await told(id)).toEqual([`mentioned:${w.member}`]);
      await applied(w, w.owner, 'document_comment.edit', {
        document_comment_id: written.id,
        body: `Look ${formatMention('m', w.member)} ${formatMention('o', w.outsider)}`,
      });
      expect(await told(id)).toEqual([`mentioned:${w.member}`, `mentioned:${w.outsider}`]);
    });

    it('tells a follower of a comment whose mention of them their switches keep back', async () => {
      const w = await world();
      const id = await newDocument(w, w.member);
      await applied(w, w.member, 'notification_preference.set', { type: 'mentioned', in_app: false, email: false });
      await applied(w, w.owner, 'document_comment.create', comment(id, `Look ${formatMention('m', w.member)}`));
      expect(await told(id)).toEqual([`commented:${w.member}`]);
    });

    it('stops telling someone who deleted their only comment', async () => {
      const w = await world();
      const id = await newDocument(w, w.owner);
      const written = comment(id, 'One');
      await applied(w, w.member, 'document_comment.create', written);
      await applied(w, w.member, 'document_comment.delete', { document_comment_id: written.id });
      await applied(w, w.owner, 'document_comment.create', comment(id, 'Two'));
      expect(await told(id)).toEqual([`commented:${w.owner}`]);
    });

    it('refuses to follow a document the person can’t see', async () => {
      const w = await world();
      const id = await newDocument(w, w.owner, { project_id: w.project });
      await refused(w, w.outsider, 'document.subscribe', { document_id: id }, 'not_found');
      await refused(w, w.guest, 'document.unsubscribe', { document_id: id }, 'not_found');
    });

    it('takes the rows along when the document moves, is deleted, comes back and is purged', async () => {
      const w = await world();
      const id = await newDocument(w, w.owner);
      await applied(w, w.member, 'document_comment.create', comment(id, 'One'));
      await applied(w, w.member, 'document.subscribe', { document_id: id });
      const [note] = await database.db.select().from(pageNotification).where(eq(pageNotification.documentId, id));
      const [choice] = await database.db.select().from(pageSubscription).where(eq(pageSubscription.documentId, id));
      const ids = [note?.id ?? '', choice?.id ?? ''];

      await applied(w, w.owner, 'document.move', {
        document_id: id,
        team_id: w.teamId,
        project_id: null,
        parent_id: null,
      });
      for (const row of ids) expect(await lastChange(row)).toMatchObject({ op: 'upsert', teamId: w.teamId });

      await applied(w, w.owner, 'document.delete', { document_id: id });
      for (const row of ids) expect(await lastChange(row)).toMatchObject({ op: 'delete' });
      await applied(w, w.owner, 'document.restore', { document_id: id });
      for (const row of ids) expect(await lastChange(row)).toMatchObject({ op: 'upsert' });

      await applied(w, w.owner, 'document.delete', { document_id: id });
      const later = new Date(clock.now().getTime() + (DOCUMENT_TRASH_DAYS + 1) * 86_400_000);
      expect(await purgeDocuments(database.db, later, 100)).toBeGreaterThan(0);
      expect(await told(id)).toEqual([]);
      expect(await followers(id)).toEqual([]);
    });
  });
});
