import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type PullResponse, pullResponseSchema } from '@thrustq/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { refusalFor, resetRefusalFor } from './main.js';
import { seedDatabase } from './seed.js';
import { DEFAULT_SEED_OPTIONS, generateSeed, SEED_WORKSPACE_SLUG, seedEmail } from './seed-data.js';

describe('the seed data', () => {
  const data = generateSeed();

  it('is the same for the same seed and different for another', () => {
    expect(generateSeed({ seed: 1, issues: 1000 })).toEqual(data);
    const other = generateSeed({ seed: 2, issues: 1000 });
    expect(other.issues.map((row) => row.id)).not.toEqual(data.issues.map((row) => row.id));
    expect(other.issues.map((row) => row.title)).not.toEqual(data.issues.map((row) => row.title));
  });

  it('has 1,000 issues over several public and private projects, with comments and labels', () => {
    expect(data.issues).toHaveLength(DEFAULT_SEED_OPTIONS.issues);
    expect(data.projects.length).toBeGreaterThanOrEqual(8);
    expect(new Set(data.issues.map((row) => row.projectId)).size).toBe(data.projects.length);
    expect(data.projects.some((row) => row.access === 'public')).toBe(true);
    expect(data.projects.some((row) => row.access === 'private')).toBe(true);
    // A private project with only the owner, one with half the team, and public ones (success criterion 3).
    const members = (projectId: string) => data.projectMembers.filter((row) => row.projectId === projectId).length;
    const privateSizes = data.projects.filter((row) => row.access === 'private').map((row) => members(row.id));
    expect(privateSizes).toContain(1);
    expect(Math.max(...privateSizes)).toBeGreaterThan(1);
    expect(data.users.length).toBeGreaterThanOrEqual(5);
    expect(data.labels.length).toBeGreaterThanOrEqual(10);
    expect(data.issueLabels.length).toBeGreaterThan(500);
    expect(data.comments.length).toBeGreaterThan(1000);
    expect(data.workspace.slug).toBe(SEED_WORKSPACE_SLUG);
  });

  it('numbers each project from 1 without gaps, with one alias per issue, and sets the next number', () => {
    for (const row of data.projects) {
      const numbers = data.issues.filter((issue) => issue.projectId === row.id).map((issue) => issue.number);
      expect(numbers).toEqual(numbers.map((_, index) => index + 1));
      expect(row.nextIssueNumber).toBe(numbers.length + 1);
    }
    expect(data.issueAliases.map((row) => `${row.projectId}/${row.number}`).sort()).toEqual(
      data.issues.map((row) => `${row.projectId}/${row.number}`).sort(),
    );
  });

  it('keeps every person to what the permission rule lets them see', () => {
    const owner = data.workspaceMembers.find((row) => row.role === 'owner')?.userId;
    const projectOf = new Map(data.projects.map((row) => [row.id, row]));
    const teamOf = new Map(
      data.teams.map((row) => [
        row.id,
        new Set(data.teamMembers.filter((m) => m.teamId === row.id).map((m) => m.userId)),
      ]),
    );
    const canSee = (userId: string, projectId: string) => {
      const row = projectOf.get(projectId);
      if (!row) return false;
      if (userId === owner) return true;
      const inTeam = teamOf.get(row.teamId)?.has(userId) === true;
      if (row.access === 'public') return inTeam;
      return inTeam && data.projectMembers.some((member) => member.projectId === projectId && member.userId === userId);
    };
    const issueProject = new Map(data.issues.map((row) => [row.id, row.projectId]));
    for (const row of data.issues) {
      expect(canSee(row.creatorId, row.projectId), 'creator').toBe(true);
      if (row.assigneeId) expect(canSee(row.assigneeId, row.projectId), 'assignee').toBe(true);
      if (row.parentId) expect(issueProject.get(row.parentId)).toBe(row.projectId);
    }
    for (const row of data.comments)
      expect(canSee(row.authorId, issueProject.get(row.issueId) as string), 'comment').toBe(true);
    for (const row of data.activityEvents)
      expect(canSee(row.actorId, issueProject.get(row.issueId) as string), 'activity').toBe(true);
  });

  it('has only one level of sub-issues and dates that do not depend on the clock', () => {
    const parents = new Set(data.issues.filter((row) => row.parentId).map((row) => row.parentId));
    expect(parents.size).toBeGreaterThan(10);
    for (const row of data.issues) expect(parents.has(row.id) && row.parentId).toBeFalsy();
    const times = data.issues.map((row) => (row.createdAt as Date).getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Date(times[0] as number).getUTCFullYear()).toBe(2026);
  });

  it('makes small workspaces too, and none at 0 issues', () => {
    expect(generateSeed({ seed: 3, issues: 20 }).issues).toHaveLength(20);
    expect(generateSeed({ seed: 3, issues: 0 }).issues).toHaveLength(0);
  });
});

describe('where the seed may run', () => {
  it('refuses production and hosted environments', () => {
    expect(refusalFor({ NODE_ENV: 'production' })).toMatch(/production/);
    expect(refusalFor({ NODE_ENV: 'development', RAILWAY_ENVIRONMENT: 'production' })).toMatch(/RAILWAY_ENVIRONMENT/);
    expect(refusalFor({ NODE_ENV: 'development' })).toBeNull();
    expect(refusalFor({})).toBeNull();
  });

  it('empties only a local database', () => {
    expect(resetRefusalFor('postgres://u:p@localhost:5432/thrustq')).toBeNull();
    expect(resetRefusalFor('postgres://u:p@127.0.0.1:55219/thrustq')).toBeNull();
    expect(resetRefusalFor('postgres://u:p@db:5432/thrustq')).toBeNull();
    expect(resetRefusalFor('postgres://u:p@monorail.proxy.rlwy.net:5432/railway')).toMatch(/not a local database/);
    expect(resetRefusalFor('not a url')).toMatch(/not a local database/);
    // `pg` lets `?host=` win over the host of the URL.
    expect(resetRefusalFor('postgres://u:p@localhost/db?host=prod.example.com')).toMatch(/prod\.example\.com/);
    expect(resetRefusalFor('postgres://u:p@localhost/db?host=127.0.0.1')).toBeNull();
  });
});

describe.runIf(hasTestDatabase)('seeding a database', () => {
  const database = setupTestDatabase();
  const data = generateSeed();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  }, 60_000);

  afterAll(() => app?.close());

  async function pull(userId: string, body: Record<string, unknown>) {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: data.workspace.id, ...body });
    expect(response.status, JSON.stringify(response.body).slice(0, 500)).toBe(200);
    const answer: PullResponse = pullResponseSchema.parse(response.body);
    if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
    return answer;
  }

  const idsOf = (answer: Awaited<ReturnType<typeof pull>>, entity: string) =>
    answer.changes.filter((entry) => entry.entity === entity).map((entry) => entry.id);

  it('writes a workspace that the owner pulls completely', async () => {
    const counts = await seedDatabase(database.db);
    expect(counts).toMatchObject({ issues: 1000, projects: data.projects.length, users: data.users.length });

    const owner = data.users[0]?.id as string;
    const answer = await pull(owner, { cursor: null, held: { teams: [], projects: [] } });
    const expected: Record<string, readonly { id: string }[]> = {
      workspace: [data.workspace],
      user: data.users,
      workspace_member: data.workspaceMembers,
      label: data.labels,
      team: data.teams,
      team_member: data.teamMembers,
      project: data.projects,
      project_member: data.projectMembers,
      issue: data.issues,
      issue_alias: data.issueAliases,
      issue_label: data.issueLabels,
      assignment_marker: data.assignmentMarkers.filter((row) => row.userId === owner),
      comment: data.comments,
      activity_event: data.activityEvents,
    };
    for (const [entity, rows] of Object.entries(expected)) {
      expect(idsOf(answer, entity).sort(), entity).toEqual(rows.map((row) => row.id).sort());
    }
    expect(answer.bootstrap.projects).toHaveLength(data.projects.length);
  }, 60_000);

  it('gives a member only the projects they can see, and a later pull from the cursor has nothing new', async () => {
    const ben = data.users[1]?.id as string;
    const answer = await pull(ben, { cursor: null, held: { teams: [], projects: [] } });
    const visible = new Set(answer.bootstrap.projects);
    const expected = data.issues.filter((row) => visible.has(row.projectId)).map((row) => row.id);
    expect(idsOf(answer, 'issue').sort()).toEqual(expected.sort());
    // Ben is in the Web and Mobile teams: not the Platform projects, and not the Security project.
    expect(visible.size).toBeLessThan(data.projects.length);
    expect(expected.length).toBeGreaterThan(300);
    expect(expected.length).toBeLessThan(data.issues.length);

    const again = await pull(ben, {
      cursor: answer.cursor,
      held: { teams: answer.bootstrap.teams, projects: answer.bootstrap.projects },
    });
    expect(again.changes).toHaveLength(0);
  }, 60_000);

  it('records one change per row, in a counter without gaps', async () => {
    const { rows } = await database.db.execute<{ last_seq: string; changes: string; rows: string }>(sql`
      select c.last_seq::text, (select count(*) from change)::text as changes, count(*)::text as rows
      from workspace_counter c group by c.last_seq`);
    const total =
      1 +
      data.users.length +
      data.workspaceMembers.length +
      data.labels.length +
      data.teams.length +
      data.teamMembers.length +
      data.projects.length +
      data.projectMembers.length +
      data.issues.length +
      data.issueAliases.length +
      data.issueLabels.length +
      data.assignmentMarkers.length +
      data.comments.length +
      data.activityEvents.length;
    expect(Number(rows[0]?.last_seq)).toBe(total);
    expect(Number(rows[0]?.changes)).toBe(total);
  });

  it('refuses a database that already has data', async () => {
    await expect(seedDatabase(database.db)).rejects.toThrow(/not empty/);
  });

  it('makes sign-in addresses the owner and a member can use', () => {
    expect(data.users[0]?.email).toBe(seedEmail(0));
    expect(data.users[1]?.email).toBe(seedEmail(1));
  });
});
