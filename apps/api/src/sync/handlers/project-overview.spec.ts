import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, issue, milestone, project, projectUpdate } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createIssue,
  createMilestone,
  createProject,
  createProjectMember,
  createProjectUpdate,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';

// A project's overview, milestones, updates and unarchive (#696) through the real endpoint, and the lead a person loses
// with their access. Who receives the rows is in the leak suite and `change-scope.spec.ts`.

let counter = 0;
const uuid7 = () => `0193f900-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('project overview, milestones and updates', () => {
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

  /** A workspace with an owner, a team with a public and a private project, and people in and out of them. */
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
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const projectRow = async (id: string) => (await database.db.select().from(project).where(eq(project.id, id)))[0];
  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const activityOf = async (issueId: string) =>
    (
      await database.db
        .select()
        .from(activityEvent)
        .where(eq(activityEvent.issueId, issueId))
        .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id))
    ).filter((event) => event.kind === 'milestone_changed');

  describe('project.set_overview', () => {
    it('writes the fields sent and no others, by anyone who sees the project, and nothing for the values it has', async () => {
      const w = await world();
      const args = {
        project_id: w.open.id,
        description: 'The **plan**',
        icon: 'rocket',
        color: 'blue',
        status: 'in_progress',
        priority: 'high',
        lead_id: w.insider,
        start_date: '2027-01-01',
        target_date: '2027-03-01',
      };
      expect(await run(w, w.member, 'project.set_overview', args)).toMatchObject(applied);
      expect(await projectRow(w.open.id)).toMatchObject({
        description: 'The **plan**',
        icon: 'rocket',
        color: 'blue',
        status: 'in_progress',
        priority: 'high',
        leadId: w.insider,
        startDate: '2027-01-01',
        targetDate: '2027-03-01',
        name: w.open.name,
      });
      expect(await run(w, w.member, 'project.set_overview', args)).toMatchObject(applied);
      expect(await changesOf(w.open.id)).toHaveLength(1);

      expect(await run(w, w.owner, 'project.set_overview', { project_id: w.open.id, lead_id: null })).toMatchObject(
        applied,
      );
      expect(await projectRow(w.open.id)).toMatchObject({ leadId: null, status: 'in_progress' });
    });

    it('refuses a lead who can’t see the project, a stranger to it, and dates the wrong way round', async () => {
      const w = await world();
      const set = (userId: string, args: Record<string, unknown>) =>
        run(w, userId, 'project.set_overview', { project_id: w.secret.id, ...args });

      expect(await set(w.insider, { lead_id: w.member })).toMatchObject(rejected('assignee_no_access'));
      expect(await set(w.member, { status: 'completed' })).toMatchObject(rejected('not_found'));
      expect(await set(w.insider, { target_date: '2027-02-01' })).toMatchObject(applied);
      expect(await set(w.insider, { start_date: '2027-03-01' })).toMatchObject(rejected('validation_failed'));
      expect(await set(w.insider, {})).toMatchObject(rejected('validation_failed'));
      expect(await projectRow(w.secret.id)).toMatchObject({ leadId: null, status: 'backlog', startDate: null });
    });

    it('refuses an archived project', async () => {
      const w = await world();
      const gone = await createProject(database.db, { teamId: w.team.id, archivedAt: new Date() });
      expect(await run(w, w.owner, 'project.set_overview', { project_id: gone.id, status: 'paused' })).toMatchObject(
        rejected('archived'),
      );
    });
  });

  describe('the lead of a project the person loses', () => {
    const led = async (projectId: string, userId: string) =>
      database.db.update(project).set({ leadId: userId }).where(eq(project.id, projectId));
    const expectCleared = async (projectId: string) => {
      expect(await projectRow(projectId)).toMatchObject({ leadId: null });
      expect(await changesOf(projectId)).not.toHaveLength(0);
    };

    it('is cleared by project_member.remove', async () => {
      const w = await world();
      await led(w.secret.id, w.insider);
      expect(
        await run(w, w.owner, 'project_member.remove', { project_id: w.secret.id, user_id: w.insider }),
      ).toMatchObject(applied);
      await expectCleared(w.secret.id);
    });

    it('is cleared by making the project private', async () => {
      const w = await world();
      await led(w.open.id, w.member);
      expect(
        await run(w, w.owner, 'project.set_access', { project_id: w.open.id, access: 'private', member_ids: [] }),
      ).toMatchObject(applied);
      await expectCleared(w.open.id);
    });

    it.each(['team_member.remove', 'workspace_member.remove'])('is cleared by %s', async (name) => {
      const w = await world();
      await led(w.open.id, w.member);
      const args = name === 'team_member.remove' ? { team_id: w.team.id, user_id: w.member } : { user_id: w.member };
      expect(await run(w, w.owner, name, args)).toMatchObject(applied);
      await expectCleared(w.open.id);
    });

    it('is cleared when an owner who leads a project outside their teams is made a member', async () => {
      const w = await world();
      const other = (await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role: 'owner' })).userId;
      await led(w.secret.id, other);
      expect(await run(w, w.owner, 'workspace_member.set_role', { user_id: other, role: 'member' })).toMatchObject(
        applied,
      );
      await expectCleared(w.secret.id);
    });
  });

  describe('project.unarchive', () => {
    it('brings an archived project back, for an owner only, and is a no-op on one that isn’t archived', async () => {
      const w = await world();
      const gone = await createProject(database.db, { teamId: w.team.id, archivedAt: new Date() });
      expect(await run(w, w.member, 'project.unarchive', { project_id: gone.id })).toMatchObject(rejected('forbidden'));
      expect(await run(w, w.owner, 'project.unarchive', { project_id: gone.id })).toMatchObject(applied);
      expect(await projectRow(gone.id)).toMatchObject({ archivedAt: null });
      expect(await run(w, w.owner, 'project.unarchive', { project_id: gone.id })).toMatchObject(applied);
      expect(await changesOf(gone.id)).toHaveLength(1);
    });
  });

  describe('milestones', () => {
    const milestoneRows = (projectId: string) =>
      database.db.select().from(milestone).where(eq(milestone.projectId, projectId));

    it('are created, renamed and dated by anyone who sees the project', async () => {
      const w = await world();
      const id = uuid7();
      const create = { id, project_id: w.open.id, name: ' Beta ', target_date: '2027-02-01' };
      expect(await run(w, w.member, 'milestone.create', create)).toMatchObject(applied);
      expect(await run(w, w.member, 'milestone.create', create)).toMatchObject(rejected('id_conflict'));
      expect(await run(w, w.member, 'milestone.update', { milestone_id: id, name: 'Public beta' })).toMatchObject(
        applied,
      );
      expect(await run(w, w.member, 'milestone.update', { milestone_id: id, target_date: null })).toMatchObject(
        applied,
      );
      expect(await milestoneRows(w.open.id)).toMatchObject([{ id, name: 'Public beta', targetDate: null }]);
      expect(await run(w, w.member, 'milestone.update', { milestone_id: id, name: 'Public beta' })).toMatchObject(
        applied,
      );
      expect(await changesOf(id)).toHaveLength(3);
    });

    it('take issues of their own project only, with an entry for each change', async () => {
      const w = await world();
      const mine = await createMilestone(database.db, { projectId: w.open.id });
      const theirs = await createMilestone(database.db, { projectId: w.secret.id });
      const elsewhere = await createMilestone(database.db);
      const row = await createIssue(database.db, { projectId: w.open.id, creatorId: w.owner });
      const set = (userId: string, milestoneId: string | null) =>
        run(w, userId, 'issue.set_milestone', { issue_id: row.id, milestone_id: milestoneId });

      // Of another project, seen or not, and of another workspace: the same answer.
      for (const userId of [w.owner, w.member]) {
        expect(await set(userId, theirs.id)).toMatchObject(rejected('not_found'));
        expect(await set(userId, elsewhere.id)).toMatchObject(rejected('not_found'));
      }
      expect(await set(w.member, mine.id)).toMatchObject(applied);
      expect(await set(w.member, mine.id)).toMatchObject(applied);
      expect(await issueRow(row.id)).toMatchObject({ milestoneId: mine.id });
      expect(await set(w.member, null)).toMatchObject(applied);
      expect((await activityOf(row.id)).map((event) => event.data)).toEqual([
        { from: null, to: mine.id },
        { from: mine.id, to: null },
      ]);
    });

    it('leave an issue that moves to another project, with an entry that names no milestone', async () => {
      const w = await world();
      const mine = await createMilestone(database.db, { projectId: w.secret.id });
      const row = await createIssue(database.db, { projectId: w.secret.id, creatorId: w.owner, milestoneId: mine.id });
      expect(await run(w, w.owner, 'issue.move', { issue_id: row.id, project_id: w.open.id })).toMatchObject(applied);
      expect(await issueRow(row.id)).toMatchObject({ projectId: w.open.id, milestoneId: null });
      expect((await activityOf(row.id)).map((event) => event.data)).toEqual([
        { from: null, to: null, reason: 'moved' },
      ]);
    });

    it('leave their issues behind when deleted', async () => {
      const w = await world();
      const mine = await createMilestone(database.db, { projectId: w.open.id });
      const one = await createIssue(database.db, { projectId: w.open.id, creatorId: w.owner, milestoneId: mine.id });
      const two = await createIssue(database.db, { projectId: w.open.id, creatorId: w.owner, milestoneId: mine.id });
      expect(await run(w, w.stranger, 'milestone.delete', { milestone_id: mine.id })).toMatchObject(
        rejected('not_found'),
      );
      expect(await run(w, w.member, 'milestone.delete', { milestone_id: mine.id })).toMatchObject(applied);
      expect(await milestoneRows(w.open.id)).toEqual([]);
      for (const row of [one, two]) {
        expect(await issueRow(row.id)).toMatchObject({ milestoneId: null });
        expect((await activityOf(row.id)).map((event) => event.data)).toEqual([
          { from: mine.id, to: null, reason: 'deleted' },
        ]);
      }
      expect((await changesOf(mine.id)).map((entry) => entry.op)).toEqual(['delete']);
    });

    it('can’t change in an archived project', async () => {
      const w = await world();
      const gone = await createProject(database.db, { teamId: w.team.id, archivedAt: new Date() });
      const mine = await createMilestone(database.db, { projectId: gone.id });
      expect(await run(w, w.owner, 'milestone.create', { id: uuid7(), project_id: gone.id, name: 'x' })).toMatchObject(
        rejected('archived'),
      );
      expect(await run(w, w.owner, 'milestone.delete', { milestone_id: mine.id })).toMatchObject(rejected('archived'));
    });
  });

  describe('project updates', () => {
    const updateRows = (projectId: string) =>
      database.db.select().from(projectUpdate).where(eq(projectUpdate.projectId, projectId));

    it('are posted by anyone who sees the project and edited by their author', async () => {
      const w = await world();
      const id = uuid7();
      expect(
        await run(w, w.member, 'project_update.create', {
          id,
          project_id: w.open.id,
          health: 'at_risk',
          body: 'Slipping',
        }),
      ).toMatchObject(applied);
      expect(await updateRows(w.open.id)).toMatchObject([
        { id, authorId: w.member, health: 'at_risk', body: 'Slipping', editedAt: null },
      ]);
      for (const other of [w.owner, w.insider]) {
        expect(await run(w, other, 'project_update.edit', { project_update_id: id, body: 'no' })).toMatchObject(
          rejected('forbidden'),
        );
      }
      expect(
        await run(w, w.member, 'project_update.edit', { project_update_id: id, health: 'on_track' }),
      ).toMatchObject(applied);
      const [edited] = await updateRows(w.open.id);
      expect(edited).toMatchObject({ health: 'on_track', body: 'Slipping' });
      expect(edited?.editedAt).not.toBeNull();
    });

    it('are deleted by their author or an owner', async () => {
      const w = await world();
      const own = await createProjectUpdate(database.db, { projectId: w.open.id, authorId: w.member });
      const other = await createProjectUpdate(database.db, { projectId: w.open.id, authorId: w.member });
      const remove = (userId: string, updateId: string) =>
        run(w, userId, 'project_update.delete', { project_update_id: updateId });
      expect(await remove(w.insider, own.id)).toMatchObject(rejected('forbidden'));
      expect(await remove(w.member, own.id)).toMatchObject(applied);
      expect(await remove(w.owner, other.id)).toMatchObject(applied);
      expect(await updateRows(w.open.id)).toEqual([]);
      expect(await remove(w.member, own.id)).toMatchObject(rejected('not_found'));
    });
  });
});
