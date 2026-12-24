import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { eq, or } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { issue, issueAlias, issueRelation } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// An issue ID written in a description or a comment relates the two issues, and an import keeps the day an issue was
// written (#776), through the push endpoint.

let counter = 0;
const uuid7 = () => `0193f901-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('issue references', () => {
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
  /** In the team, not in the private project: sees the public project only. */
  const teamMember = () => fixture.viewers.teamMember.actor.userId;
  const projectMember = () => fixture.viewers.projectMember.actor.userId;
  const publicProject = () => fixture.public.project;
  const privateProject = () => fixture.private.project;

  const push = async (userId: string, mutations: MutationEnvelope[], inWorkspace = workspaceId()) => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: inWorkspace, client_id: uuid7(), mutations });
    return response;
  };
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const response = await push(userId, [{ mutation_id: uuid7(), name, args }]);
    expect(response.status).toBe(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  const create = (userId: string, description: string, extra: Record<string, unknown> = {}) => {
    const id = uuid7();
    return run(userId, 'issue.create', {
      id,
      project_id: publicProject().id,
      title: 'Writes about others',
      description,
      ...extra,
    }).then((result) => {
      expect(result.status).toBe('applied');
      return id;
    });
  };
  const publicIssue = () => createIssue(database.db, { projectId: publicProject().id });
  const privateIssue = () => createIssue(database.db, { projectId: privateProject().id });
  const keyOf = (row: { number: number }, project = publicProject()) => `${project.prefix}-${row.number}`;
  const relatedTo = async (issueId: string) => {
    const rows = await database.db
      .select()
      .from(issueRelation)
      .where(or(eq(issueRelation.issueId, issueId), eq(issueRelation.relatedIssueId, issueId)));
    return rows.map((row) => `${row.type}:${row.issueId === issueId ? row.relatedIssueId : row.issueId}`).sort();
  };

  it('relates the issues a new description names, not those in code', async () => {
    const [named, quoted] = [await publicIssue(), await publicIssue()];
    const id = await create(teamMember(), `Same as ${keyOf(named)}, see \`${keyOf(quoted)}\`.`);
    expect(await relatedTo(id)).toEqual([`related:${named.id}`]);
  });

  it('relates what an edit or a comment adds, once, and keeps a removed relation removed', async () => {
    const [first, second] = [await publicIssue(), await publicIssue()];
    const id = await create(teamMember(), `About ${keyOf(first)}`);
    await run(teamMember(), 'issue_relation.remove', { issue_id: id, related_issue_id: first.id, type: 'related' });
    await run(teamMember(), 'issue.set_description', {
      issue_id: id,
      description: `Still about ${keyOf(first)}`,
      base_version: 0,
    });
    expect(await relatedTo(id)).toEqual([]);

    const commentId = uuid7();
    await run(teamMember(), 'comment.create', { id: commentId, issue_id: id, body: 'nothing yet' });
    await run(teamMember(), 'comment.edit', { comment_id: commentId, body: `and ${keyOf(second)}` });
    expect(await relatedTo(id)).toEqual([`related:${second.id}`]);
    await run(teamMember(), 'comment.create', { id: uuid7(), issue_id: id, body: `${keyOf(second)} again` });
    expect(await relatedTo(id)).toEqual([`related:${second.id}`]);
  });

  it('relates nothing for a text that says it is imported', async () => {
    const named = await publicIssue();
    const id = await create(teamMember(), keyOf(named), { references: false });
    const args = { id: uuid7(), issue_id: id, body: keyOf(named), references: false };
    expect(await run(teamMember(), 'comment.create', args)).toMatchObject({ status: 'applied' });
    expect(await relatedTo(id)).toEqual([]);
  });

  it('adds no second relation to a pair that has one', async () => {
    const other = await publicIssue();
    const id = await create(teamMember(), '');
    await run(teamMember(), 'issue_relation.add', { issue_id: other.id, related_issue_id: id, type: 'blocks' });
    await run(teamMember(), 'comment.create', { id: uuid7(), issue_id: id, body: keyOf(other) });
    expect(await relatedTo(id)).toEqual([`blocks:${other.id}`]);
  });

  it('finds an issue by an ID it had before', async () => {
    const moved = await publicIssue();
    await database.db.insert(issueAlias).values({ issueId: moved.id, projectId: publicProject().id, number: 90_001 });
    const id = await create(teamMember(), `${publicProject().prefix}-90001`);
    expect(await relatedTo(id)).toEqual([`related:${moved.id}`]);
  });

  it('says nothing about an issue the writer cannot see', async () => {
    const hidden = await privateIssue();
    const unseen = await create(teamMember(), keyOf(hidden, privateProject()));
    expect(await relatedTo(unseen)).toEqual([]);
    const seen = await create(projectMember(), keyOf(hidden, privateProject()));
    expect(await relatedTo(seen)).toEqual([`related:${hidden.id}`]);
  });

  it('keeps the day an imported issue was written, and reads a later one as now', async () => {
    const createdAt = async (value: string) => {
      const id = await create(teamMember(), '', { created_at: value });
      const [row] = await database.db.select().from(issue).where(eq(issue.id, id));
      return row?.createdAt.getTime() ?? 0;
    };
    expect(await createdAt('2020-03-04T05:06:07.000Z')).toBe(Date.parse('2020-03-04T05:06:07.000Z'));
    expect(await createdAt('2999-01-01T00:00:00.000Z')).toBeLessThanOrEqual(Date.now() + 1000);
  });
});
