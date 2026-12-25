import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import {
  issue,
  issueTemplate,
  milestone,
  project,
  projectUpdateComment,
  projectUpdateReaction,
  teamStatus,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createIssue,
  createMilestone,
  createProject,
  createProjectUpdate,
  createProjectUpdateComment,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';

// What #775 adds to the writes: comments and reactions on project updates, the description of a milestone, the
// milestone of a new issue, the team status of a template and the time an issue was done. Who receives the rows is in
// the leak suite; the common path of each is vector 40.

let counter = 0;
const uuid7 = () => `0193fb00-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('planning gaps (#775)', () => {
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

  /** A workspace with an owner, a team with two members and a public project with one update by the first member. */
  async function world() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const { id: teamId } = await createTeam(database.db, { workspaceId });
    const author = (await createTeamMember(database.db, { teamId })).userId;
    const other = (await createTeamMember(database.db, { teamId })).userId;
    const projectId = (await createProject(database.db, { workspaceId, teamId })).id;
    const updateId = (await createProjectUpdate(database.db, { projectId, authorId: author })).id;
    return { workspaceId, owner, teamId, author, other, projectId, updateId };
  }
  type World = Awaited<ReturnType<typeof world>>;

  async function run(w: World, userId: string, name: string, args: Record<string, unknown>) {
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

  const applied = (result: MutationResultEntry) =>
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'applied' });
  const rejected = (result: MutationResultEntry, code: string) =>
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'rejected', code });

  const commentOf = async (id: string) =>
    (await database.db.select().from(projectUpdateComment).where(eq(projectUpdateComment.id, id)))[0];

  it('lets only the author edit a comment on an update, and the author or an owner delete it', async () => {
    const w = await world();
    const first = uuid7();
    const second = uuid7();
    for (const id of [first, second]) {
      applied(
        await run(w, w.author, 'project_update_comment.create', { id, project_update_id: w.updateId, body: 'Why?' }),
      );
    }

    rejected(await run(w, w.other, 'project_update_comment.edit', { comment_id: first, body: 'No' }), 'forbidden');
    rejected(await run(w, w.owner, 'project_update_comment.edit', { comment_id: first, body: 'No' }), 'forbidden');
    rejected(await run(w, w.other, 'project_update_comment.delete', { comment_id: first }), 'forbidden');
    applied(await run(w, w.author, 'project_update_comment.edit', { comment_id: first, body: 'Why not?' }));
    expect(await commentOf(first)).toMatchObject({ body: 'Why not?', editedAt: expect.any(Date) });

    applied(await run(w, w.author, 'project_update_comment.delete', { comment_id: first }));
    applied(await run(w, w.owner, 'project_update_comment.delete', { comment_id: second }));
    expect(await commentOf(first)).toBeUndefined();
    expect(await commentOf(second)).toBeUndefined();
    rejected(await run(w, w.author, 'project_update_comment.edit', { comment_id: first, body: 'x' }), 'not_found');
  });

  it('lets a guest of the team comment and react, and an admin delete another person’s comment (#715)', async () => {
    const w = await world();
    const person = async (role: 'admin' | 'guest') => {
      const { userId } = await createWorkspaceMember(database.db, { workspaceId: w.workspaceId, role });
      await createTeamMember(database.db, { teamId: w.teamId, userId });
      return userId;
    };
    const [admin, guest] = [await person('admin'), await person('guest')];
    const id = uuid7();
    const create = { id, project_update_id: w.updateId, body: 'From outside' };
    applied(await run(w, guest, 'project_update_comment.create', create));
    applied(
      await run(w, guest, 'project_update_reaction.add', { id: uuid7(), project_update_id: w.updateId, emoji: '👍' }),
    );
    rejected(await run(w, admin, 'project_update_comment.edit', { comment_id: id, body: 'No' }), 'forbidden');
    applied(await run(w, admin, 'project_update_comment.delete', { comment_id: id }));
    expect(await commentOf(id)).toBeUndefined();

    // A guest of no team of the project does not learn that the update is there.
    const { userId: stranger } = await createWorkspaceMember(database.db, {
      workspaceId: w.workspaceId,
      role: 'guest',
    });
    rejected(await run(w, stranger, 'project_update_comment.create', { ...create, id: uuid7() }), 'not_found');
  });

  it('keeps one reaction per person, emoji and target, and takes them along with the update', async () => {
    const w = await world();
    const comment = await createProjectUpdateComment(database.db, { projectUpdateId: w.updateId });
    const target = { project_update_id: w.updateId, emoji: '👍' };
    const reactions = () =>
      database.db.select().from(projectUpdateReaction).where(eq(projectUpdateReaction.projectUpdateId, w.updateId));

    applied(await run(w, w.other, 'project_update_reaction.add', { id: uuid7(), ...target }));
    applied(await run(w, w.other, 'project_update_reaction.add', { id: uuid7(), ...target }));
    applied(await run(w, w.other, 'project_update_reaction.add', { id: uuid7(), ...target, comment_id: comment.id }));
    expect(await reactions()).toHaveLength(2);

    // A comment of another update is no target.
    const elsewhere = await createProjectUpdateComment(database.db);
    rejected(
      await run(w, w.other, 'project_update_reaction.add', { id: uuid7(), ...target, comment_id: elsewhere.id }),
      'not_found',
    );
    // Nobody takes back another person's.
    applied(await run(w, w.author, 'project_update_reaction.remove', target));
    expect(await reactions()).toHaveLength(2);

    applied(await run(w, w.author, 'project_update.delete', { project_update_id: w.updateId }));
    expect(await reactions()).toEqual([]);
    expect(await commentOf(comment.id)).toBeUndefined();
  });

  it('refuses to write on the updates of an archived project', async () => {
    const w = await world();
    const comment = await createProjectUpdateComment(database.db, { projectUpdateId: w.updateId });
    await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, w.projectId));

    const args = { project_update_id: w.updateId };
    rejected(await run(w, w.author, 'project_update_comment.create', { id: uuid7(), ...args, body: 'x' }), 'archived');
    rejected(await run(w, w.owner, 'project_update_comment.delete', { comment_id: comment.id }), 'archived');
    rejected(await run(w, w.author, 'project_update_reaction.add', { id: uuid7(), ...args, emoji: '👍' }), 'archived');
  });

  it('writes the description of a milestone, and drops the milestone of a new issue that is not of its project', async () => {
    const w = await world();
    const id = uuid7();
    applied(await run(w, w.author, 'milestone.create', { id, project_id: w.projectId, name: 'Beta' }));
    const description = async () =>
      (await database.db.select().from(milestone).where(eq(milestone.id, id)))[0]?.description;
    expect(await description()).toBe('');
    applied(await run(w, w.author, 'milestone.update', { milestone_id: id, description: 'For testers.' }));
    expect(await description()).toBe('For testers.');

    const create = async (milestoneId: string) => {
      const issueId = uuid7();
      const result = await run(w, w.author, 'issue.create', {
        id: issueId,
        project_id: w.projectId,
        title: 'Invite',
        milestone_id: milestoneId,
      });
      applied(result);
      const [row] = await database.db.select().from(issue).where(eq(issue.id, issueId));
      return { row, result: result.status === 'applied' ? result.result : undefined };
    };

    const kept = await create(id);
    expect(kept.row?.milestoneId).toBe(id);
    expect(kept.result).not.toHaveProperty('milestone_dropped');

    const elsewhere = await createMilestone(database.db);
    const dropped = await create(elsewhere.id);
    expect(dropped.row?.milestoneId).toBeNull();
    expect(dropped.result).toMatchObject({ milestone_dropped: true });
  });

  it('records when an issue was done, and forgets it when the issue is open again', async () => {
    const w = await world();
    const { id } = await createIssue(database.db, { projectId: w.projectId, creatorId: w.author });
    const completedAt = async () =>
      (await database.db.select().from(issue).where(eq(issue.id, id)))[0]?.completedAt ?? null;
    const set = async (status: string) => applied(await run(w, w.author, 'issue.set_status', { issue_id: id, status }));

    expect(await completedAt()).toBeNull();
    await set('done');
    const done = await completedAt();
    expect(done).toBeInstanceOf(Date);
    // Another write of the issue leaves the time alone.
    applied(await run(w, w.author, 'issue.set_title', { issue_id: id, title: 'Renamed' }));
    expect(await completedAt()).toEqual(done);
    await set('canceled');
    expect(await completedAt()).toBeNull();
  });

  it('gives a template a status of its team, and moves it when that status is deleted', async () => {
    const w = await world();
    const statusId = uuid7();
    applied(
      await run(w, w.owner, 'team_status.create', {
        id: statusId,
        team_id: w.teamId,
        category: 'in_progress',
        name: 'In QA',
      }),
    );
    const id = uuid7();
    const preset = { title: '', description: '', priority: null, assignee_id: null, label_ids: [], estimate: null };
    const fields = {
      ...preset,
      name: 'Check',
      status: 'todo',
      status_id: statusId,
      project_id: null,
      due_in_days: null,
      sub_issues: [{ ...preset, title: 'Sub', status: null, status_id: statusId }],
      repeat: null,
    };
    applied(await run(w, w.author, 'issue_template.create', { id, team_id: w.teamId, ...fields }));
    const stored = async () => (await database.db.select().from(issueTemplate).where(eq(issueTemplate.id, id)))[0];
    // The team's status wins over the category sent with it.
    expect(await stored()).toMatchObject({ status: 'in_progress', statusId });
    expect((await stored())?.subIssues).toMatchObject([{ status: 'in_progress', status_id: statusId }]);

    // A client from before team statuses sends the template without the keys: the status stays with its category.
    const { status_id: _, ...older } = fields;
    applied(
      await run(w, w.author, 'issue_template.update', {
        template_id: id,
        ...older,
        name: 'Check again',
        status: 'in_progress',
        sub_issues: [{ ...preset, title: 'Sub', status: 'in_progress' }],
      }),
    );
    expect(await stored()).toMatchObject({ name: 'Check again', statusId });
    expect((await stored())?.subIssues).toMatchObject([{ status_id: statusId }]);

    // The same client removes the first of two sub-issues: the one left does not take its status.
    const sub = { ...preset, status: 'in_progress' };
    const save = (subIssues: Record<string, unknown>[]) =>
      run(w, w.author, 'issue_template.update', {
        template_id: id,
        ...older,
        name: 'Check again',
        status: 'in_progress',
        sub_issues: subIssues,
      });
    applied(
      await save([
        { ...sub, title: 'Sub', status_id: statusId },
        { ...sub, title: 'Second', status_id: null },
      ]),
    );
    applied(await save([{ ...sub, title: 'Second' }]));
    expect((await stored())?.subIssues[0]).not.toHaveProperty('status_id');
    applied(await save([{ ...sub, title: 'Sub', status_id: statusId }]));

    applied(await run(w, w.owner, 'team_status.delete', { id: statusId }));
    const statuses = await database.db.select().from(teamStatus).where(eq(teamStatus.teamId, w.teamId));
    const fallback = statuses.find((row) => row.category === 'in_progress')?.id;
    expect(fallback).toBeDefined();
    expect(await stored()).toMatchObject({ statusId: fallback });
    expect((await stored())?.subIssues).toMatchObject([{ status_id: fallback }]);
  });
});
