import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationResultEntry, pullResponseSchema, pushResponseSchema } from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { change, initiative, initiativeProject, initiativeUpdate, pageNotification } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';

// Initiatives, their projects and their updates (#709) through the real endpoints. The leak of a hidden project is also
// covered by the leak suite.

let counter = 0;
const uuid7 = () => `0193f709-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('initiatives', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  /** An owner, a team with a public and a private project, a member of each kind and someone outside the team. */
  async function world() {
    const db = database.db;
    const { id: workspaceId } = await createWorkspace(db);
    const owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId });
    const member = (await createTeamMember(db, { teamId: team.id })).userId;
    const insider = (await createTeamMember(db, { teamId: team.id })).userId;
    const stranger = (await createWorkspaceMember(db, { workspaceId })).userId;
    const open = await createProject(db, { teamId: team.id });
    const secret = await createProject(db, { teamId: team.id, access: 'private' });
    await createProjectMember(db, { projectId: secret.id, userId: insider });
    return { workspaceId, owner, team, member, insider, stranger, open, secret };
  }
  type World = Awaited<ReturnType<typeof world>>;

  async function run(w: World, userId: string, name: string, args: Record<string, unknown>) {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({
        protocol_version: 1,
        workspace_id: w.workspaceId,
        client_id: uuid7(),
        mutations: [{ mutation_id: uuid7(), name, args }],
      })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    return parsed.results[0] as MutationResultEntry;
  }
  const applied = { status: 'applied' };
  const rejected = (code: string) => ({ status: 'rejected', code });

  /** The ids of a first pull, by entity. */
  async function pulled(w: World, userId: string) {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: w.workspaceId, cursor: null, held: { teams: [], projects: [] } })
      .expect(200);
    const parsed = pullResponseSchema.parse(response.body);
    if (parsed.type !== 'changes') throw new Error('expected changes');
    return (entity: string) => parsed.changes.filter((c) => c.entity === entity).map((c) => c.id);
  }

  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const initiativeRow = async (id: string) =>
    (await database.db.select().from(initiative).where(eq(initiative.id, id)))[0];
  const linksOf = (id: string) =>
    database.db.select().from(initiativeProject).where(eq(initiativeProject.initiativeId, id));
  const reportsOf = (id: string) =>
    database.db.select().from(initiativeUpdate).where(eq(initiativeUpdate.initiativeId, id));

  async function created(w: World, userId: string, args: Record<string, unknown> = {}) {
    const id = uuid7();
    expect(await run(w, userId, 'initiative.create', { id, name: 'Launch', ...args })).toMatchObject(applied);
    return id;
  }

  it('is created and changed by any member, its owner a current member of the workspace', async () => {
    const w = await world();
    const id = await created(w, w.stranger, { owner_id: w.member, target_date: '2027-03-01' });
    expect(await initiativeRow(id)).toMatchObject({
      name: 'Launch',
      status: 'planned',
      ownerId: w.member,
      creatorId: w.stranger,
      targetDate: '2027-03-01',
    });
    expect(await run(w, w.stranger, 'initiative.create', { id, name: 'Again' })).toMatchObject(rejected('id_conflict'));

    expect(await run(w, w.member, 'initiative.update', { initiative_id: id, status: 'active' })).toMatchObject(applied);
    const after = await changesOf(id);
    expect(await run(w, w.member, 'initiative.update', { initiative_id: id, status: 'active' })).toMatchObject(applied);
    expect(await changesOf(id)).toHaveLength(after.length);

    const { userId: outsider } = await createWorkspaceMember(database.db, {
      workspaceId: (await createWorkspace(database.db)).id,
    });
    expect(await run(w, w.member, 'initiative.update', { initiative_id: id, owner_id: outsider })).toMatchObject(
      rejected('membership_invalid'),
    );
    expect(await run(w, w.member, 'initiative.update', { initiative_id: uuid7(), name: 'x' })).toMatchObject(
      rejected('not_found'),
    );
  });

  it('takes a project only from someone who sees it, and tells only the people who see it', async () => {
    const w = await world();
    const id = await created(w, w.member);
    for (const userId of [w.member, w.stranger]) {
      expect(
        await run(w, userId, 'initiative.add_project', { initiative_id: id, project_id: w.secret.id }),
      ).toMatchObject(rejected('not_found'));
    }
    const before = await initiativeRow(id);
    const changesBefore = await changesOf(id);
    for (const projectId of [w.secret.id, w.open.id, w.open.id]) {
      expect(
        await run(w, w.insider, 'initiative.add_project', { initiative_id: id, project_id: projectId }),
      ).toMatchObject(applied);
    }
    const links = await linksOf(id);
    expect(links.map((link) => link.projectId).sort()).toEqual([w.open.id, w.secret.id].sort());
    // Nothing of the initiative itself changed: that would tell everyone about the hidden project.
    expect(await initiativeRow(id)).toEqual(before);
    expect(await changesOf(id)).toEqual(changesBefore);

    const openLink = links.find((link) => link.projectId === w.open.id)?.id as string;
    const secretLink = links.find((link) => link.projectId === w.secret.id)?.id as string;
    expect(await changesOf(secretLink)).toMatchObject([{ projectId: w.secret.id, op: 'upsert' }]);

    expect((await pulled(w, w.insider))('initiative_project').sort()).toEqual([openLink, secretLink].sort());
    expect((await pulled(w, w.member))('initiative_project')).toEqual([openLink]);
    // Outside the team: the initiative, none of its projects.
    const ofStranger = await pulled(w, w.stranger);
    expect(ofStranger('initiative')).toContain(id);
    expect(ofStranger('initiative_project')).toEqual([]);

    expect(
      await run(w, w.member, 'initiative.remove_project', { initiative_id: id, project_id: w.secret.id }),
    ).toMatchObject(rejected('not_found'));
    expect(
      await run(w, w.member, 'initiative.remove_project', { initiative_id: id, project_id: w.open.id }),
    ).toMatchObject(applied);
    expect((await linksOf(id)).map((link) => link.projectId)).toEqual([w.secret.id]);
  });

  it('is deleted by its creator or a workspace owner, with its links and updates', async () => {
    const w = await world();
    const id = await created(w, w.member, { owner_id: w.insider });
    expect(
      await run(w, w.insider, 'initiative.add_project', { initiative_id: id, project_id: w.secret.id }),
    ).toMatchObject(applied);
    const report = uuid7();
    expect(
      await run(w, w.stranger, 'initiative_update.create', {
        id: report,
        initiative_id: id,
        health: 'on_track',
        body: 'Fine',
      }),
    ).toMatchObject(applied);
    const [link] = await linksOf(id);

    expect(await run(w, w.stranger, 'initiative.delete', { initiative_id: id })).toMatchObject(rejected('forbidden'));
    // A member who can't see the hidden project deletes it all the same: the links are the initiative's to drop.
    expect(await run(w, w.member, 'initiative.delete', { initiative_id: id })).toMatchObject(applied);
    expect(await initiativeRow(id)).toBeUndefined();
    expect(await linksOf(id)).toEqual([]);
    expect(await reportsOf(id)).toEqual([]);
    for (const gone of [id, report, link?.id as string]) {
      expect((await changesOf(gone)).at(-1)?.op).toBe('delete');
    }
    const other = await created(w, w.member, { owner_id: w.insider });
    expect(await run(w, w.owner, 'initiative.delete', { initiative_id: other })).toMatchObject(applied);
  });

  // Any member may change the owner, so the owner can't be who may delete.
  it('is not made deletable by naming oneself its owner', async () => {
    const w = await world();
    const id = await created(w, w.member);
    expect(await run(w, w.stranger, 'initiative.update', { initiative_id: id, owner_id: w.stranger })).toMatchObject(
      applied,
    );
    expect(await run(w, w.stranger, 'initiative.delete', { initiative_id: id })).toMatchObject(rejected('forbidden'));
    expect(await initiativeRow(id)).toBeDefined();
  });

  it('keeps an update for its author, who alone edits it; an owner may delete it', async () => {
    const w = await world();
    const id = await created(w, w.member);
    const report = uuid7();
    const args = { id: report, initiative_id: id, health: 'at_risk', body: 'Slipping' };
    expect(await run(w, w.member, 'initiative_update.create', args)).toMatchObject(applied);
    expect(await run(w, w.member, 'initiative_update.create', args)).toMatchObject(rejected('id_conflict'));
    expect(
      await run(w, w.member, 'initiative_update.create', { ...args, id: uuid7(), initiative_id: uuid7() }),
    ).toMatchObject(rejected('not_found'));

    const edit = { initiative_update_id: report, health: 'off_track' };
    expect(await run(w, w.owner, 'initiative_update.edit', edit)).toMatchObject(rejected('forbidden'));
    expect(await run(w, w.member, 'initiative_update.edit', edit)).toMatchObject(applied);
    const [edited] = await reportsOf(id);
    expect(edited).toMatchObject({ health: 'off_track', body: 'Slipping' });
    expect(edited?.editedAt).not.toBeNull();

    const remove = { initiative_update_id: report };
    expect(await run(w, w.insider, 'initiative_update.delete', remove)).toMatchObject(rejected('forbidden'));
    expect(await run(w, w.owner, 'initiative_update.delete', remove)).toMatchObject(applied);
    expect(await reportsOf(id)).toEqual([]);
  });

  it('is not there for another workspace, whose owner knows its ids', async () => {
    const w = await world();
    const elsewhere = await world();
    const id = await created(w, w.member);
    const report = uuid7();
    const args = { id: report, initiative_id: id, health: 'on_track', body: 'Fine' };
    expect(await run(w, w.member, 'initiative_update.create', args)).toMatchObject(applied);
    const before = [await initiativeRow(id), await reportsOf(id), await changesOf(id), await changesOf(report)];

    const attempts: [string, Record<string, unknown>][] = [
      ['initiative.update', { initiative_id: id, name: 'Planted' }],
      ['initiative.delete', { initiative_id: id }],
      ['initiative.add_project', { initiative_id: id, project_id: elsewhere.open.id }],
      ['initiative.remove_project', { initiative_id: id, project_id: elsewhere.open.id }],
      ['initiative_update.create', { ...args, id: uuid7() }],
      ['initiative_update.edit', { initiative_update_id: report, body: 'Planted' }],
      ['initiative_update.delete', { initiative_update_id: report }],
    ];
    for (const [name, attempt] of attempts) {
      expect(await run(elsewhere, elsewhere.owner, name, attempt), name).toMatchObject(rejected('not_found'));
    }
    expect([await initiativeRow(id), await reportsOf(id), await changesOf(id), await changesOf(report)]).toEqual(
      before,
    );
    expect(await linksOf(id)).toEqual([]);
  });

  it('loses its owner when they are removed from the workspace', async () => {
    const w = await world();
    const id = await created(w, w.member, { owner_id: w.insider });
    const before = (await changesOf(id)).length;
    expect(await run(w, w.owner, 'workspace_member.remove', { user_id: w.insider })).toMatchObject(applied);
    expect(await initiativeRow(id)).toMatchObject({ ownerId: null });
    expect(await changesOf(id)).toHaveLength(before + 1);
  });

  it('nests five levels deep at most, without loops, and moves sub-initiatives up on delete (#810)', async () => {
    const w = await world();
    const levels: string[] = [await created(w, w.member)];
    for (let depth = 2; depth <= 5; depth++) {
      levels.push(await created(w, w.member, { parent_id: levels.at(-1) }));
    }
    const [top, second, third, , deepest] = levels as [string, string, string, string, string];
    expect(
      await run(w, w.member, 'initiative.create', { id: uuid7(), name: 'Sixth', parent_id: deepest }),
    ).toMatchObject(rejected('validation_failed'));
    for (const parent_id of [top, third]) {
      expect(await run(w, w.member, 'initiative.update', { initiative_id: top, parent_id })).toMatchObject(
        rejected('validation_failed'),
      );
    }
    expect(await run(w, w.member, 'initiative.update', { initiative_id: top, parent_id: uuid7() })).toMatchObject(
      rejected('not_found'),
    );

    expect(await run(w, w.member, 'initiative.delete', { initiative_id: second })).toMatchObject(applied);
    expect(await initiativeRow(third)).toMatchObject({ parentId: top });
    expect((await changesOf(third)).at(-1)).toMatchObject({ op: 'upsert' });
  });

  it('tells the followers of an update: its creator, its owner and subscribers, never its author (#810)', async () => {
    const w = await world();
    const id = await created(w, w.member, { owner_id: w.insider });
    expect(await run(w, w.stranger, 'initiative.subscribe', { initiative_id: id })).toMatchObject(applied);
    expect(await run(w, w.insider, 'initiative.unsubscribe', { initiative_id: id })).toMatchObject(applied);
    const post = { id: uuid7(), initiative_id: id, health: 'at_risk', body: 'Late' };
    expect(await run(w, w.owner, 'initiative_update.create', post)).toMatchObject(applied);

    const told = await database.db.select().from(pageNotification).where(eq(pageNotification.initiativeId, id));
    expect(told.map((row) => row.userId).sort()).toEqual([w.member, w.stranger].sort());
    expect(told[0]).toMatchObject({ type: 'initiative_updated', actorId: w.owner, commentId: post.id });
    for (const userId of [w.member, w.stranger]) {
      const ids = await pulled(w, userId);
      expect(ids('page_notification')).toHaveLength(1);
    }
    expect((await pulled(w, w.insider))('page_notification')).toEqual([]);

    const mine = told.find((row) => row.userId === w.member)?.id as string;
    expect(await run(w, w.stranger, 'notification.mark_read', { notification_id: mine })).toMatchObject(
      rejected('not_found'),
    );
    expect(await run(w, w.member, 'notification.mark_read', { notification_id: mine })).toMatchObject(applied);
    const [read] = await database.db.select().from(pageNotification).where(eq(pageNotification.id, mine));
    expect(read?.readAt).not.toBeNull();
    expect((await changesOf(mine)).at(-1)).toMatchObject({ entity: 'page_notification', userId: w.member });

    expect(await run(w, w.owner, 'initiative.delete', { initiative_id: id })).toMatchObject(applied);
    expect(await database.db.select().from(pageNotification).where(eq(pageNotification.initiativeId, id))).toEqual([]);
    expect((await changesOf(mine)).at(-1)).toMatchObject({ op: 'delete' });
  });

  it('is nothing a guest follows or hears of (#810)', async () => {
    const w = await world();
    const id = await created(w, w.member);
    const { userId: guest } = await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'guest' });
    for (const name of ['initiative.subscribe', 'initiative.unsubscribe']) {
      expect(await run(w, guest, name, { initiative_id: id })).toMatchObject(rejected('not_found'));
    }
  });
});
