import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type PullResponse, pullResponseSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { issue, project } from '../database/schema.js';
import { recordQueries, type SentQuery, slowdown, timeCalibration } from '../test/budget.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createLabel, createProject, createTeam, createTeamMember, createWorkspace } from '../test/factories.js';
import { changes } from './change-writer.js';

// The first-sync budget of #157, the spike's benchmark (#31: 5,000 issues, a first sync, then 10 changes) against
// the real endpoint. The workspace looks like one a team works in: 5,000 issues over 10 projects, each with the
// alias and the `issue_created` entry an `issue.create` leaves, a description, and a comment on every fifth issue.
//
// What doesn't depend on the machine is asserted exactly or with a small margin: the number of statements, the number
// of bind parameters of the largest one (it must not grow with the workspace), and the size of the answer. The times
// are held by the fastest of several runs and stretched on a busy machine (`../test/budget.ts`). The measured numbers
// are printed and recorded in the pull request.

const ISSUES = 5_000;
const PROJECTS = 10;
const COMMENT_EVERY = 5;
const RUNS = 3;

/** In ms, on an idle Apple Silicon laptop; CI runners are slower, and the calibration stretches the budget for them. */
const FIRST_SYNC_BUDGET = 1_000;
const CATCH_UP_BUDGET = 100;
/**
 * Bytes of the first sync's JSON answer, the documented budget (spec decision 31): 8 MB for the benchmark's 16,020
 * rows, about 1.4 KB per issue with its alias, Activity entry and comments (measured: 6.9 MB). Asserted per row of the
 * answer, so a fixture that grows a little doesn't fail it, with a tenth of headroom for wider rows (longer names, a
 * new column); a real jump in size still fails.
 */
const FIRST_SYNC_BYTES = 8 * 1024 * 1024;
const BENCHMARK_ROWS = 16_020;
const BYTES_PER_ROW = FIRST_SYNC_BYTES / BENCHMARK_ROWS;
const BYTES_HEADROOM = 1.1;
/**
 * Statements of one pull, whatever the size of the workspace: the transaction, the checks, one read per synced entity
 * outside the user scope and **one for the whole user scope** (#484). So it grows neither with the data nor with a new
 * user-scope entity, only with a new entity of another scope. `pull-user-scope.spec.ts` holds the one read.
 */
const MAX_STATEMENTS = 38;
/**
 * A snapshot reads the eleven entities that grow with the workspace through a cursor (#617): a declare and one fetch per
 * 2,000 rows each instead of one select, and one statement to plan the cursors. At 5,000 issues, three of them (issues,
 * aliases, Activity) take three fetches.
 */
const MAX_FIRST_SYNC_STATEMENTS = MAX_STATEMENTS + 20;
/** Bind parameters of the largest statement of a pull, whatever the size of the workspace or of the held lists. */
const MAX_PARAMETERS = 12;

describe.runIf(hasTestDatabase)('pull budget: 5,000 issues', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let ben: string;
  let projectIds: string[];

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();

    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    const team = await createTeam(db, { workspaceId });
    ben = (await createTeamMember(db, { teamId: team.id })).userId;
    projectIds = [team.defaultProjectId];
    for (let p = 1; p < PROJECTS; p++) projectIds.push((await createProject(db, { teamId: team.id })).id);
    for (let l = 0; l < 5; l++) await createLabel(db, { workspaceId });

    // In bulk: the factories write one issue per transaction, which would take longer than the pulls.
    await db.execute(sql`
      with numbered as (
        select g, (${sql.param(projectIds)}::uuid[])[1 + (g % ${PROJECTS})] as project_id, 1 + g / ${PROJECTS} as number
        from generate_series(0, ${ISSUES - 1}) as g
      )
      insert into ${issue} (project_id, number, title, description, status, priority, creator_id, assignee_id)
      select project_id, number, 'Issue number ' || g, repeat('Lorem ipsum dolor sit amet. ', 10),
        (array['backlog', 'todo', 'in_progress', 'in_review', 'done'])[1 + g % 5],
        (array['urgent', 'high', 'medium', 'low', 'none'])[1 + g % 5], ${ben}::uuid, null
      from numbered`);
    await db.execute(sql`insert into issue_alias (issue_id, project_id, number)
      select id, project_id, number from ${issue} where project_id = any(${sql.param(projectIds)}::uuid[])`);
    await db.execute(sql`insert into activity_event (issue_id, actor_id, kind, data)
      select id, ${ben}::uuid, 'issue_created', '{}'::jsonb from ${issue} where project_id = any(${sql.param(projectIds)}::uuid[])`);
    await db.execute(sql`insert into comment (issue_id, author_id, body)
      select id, ${ben}::uuid, 'A comment on ' || title from ${issue}
      where project_id = any(${sql.param(projectIds)}::uuid[]) and number % ${COMMENT_EVERY} = 0`);
    await db
      .update(project)
      .set({ nextIssueNumber: ISSUES / PROJECTS + 1 })
      .where(sql`${project.id} = any(${sql.param(projectIds)}::uuid[])`);
    // The first request of an app instance also sweeps the old rate limit counters (`RateLimiter`), one statement that
    // is not the pull's. It goes here, so no measured run has it.
    await timedPull({ cursor: null, held: { teams: [], projects: [] } });
  }, 60_000);

  afterAll(() => app?.close());

  interface Timed {
    readonly ms: number;
    readonly bytes: number;
    readonly answer: Extract<PullResponse, { type: 'changes' }>;
    readonly queries: readonly SentQuery[];
  }

  async function timedPull(body: Record<string, unknown>): Promise<Timed> {
    const recorder = recordQueries();
    let response: request.Response;
    let ms: number;
    try {
      const start = performance.now();
      response = await request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, ben)
        .send({ protocol_version: 1, workspace_id: workspaceId, ...body });
      ms = performance.now() - start;
    } finally {
      // A failed request must not leave the spy on: every later query of the file would be recorded through it.
      recorder.stop();
    }
    expect(response.status, JSON.stringify(response.body).slice(0, 500)).toBe(200);
    const answer = pullResponseSchema.parse(response.body);
    if (answer.type !== 'changes') throw new Error(`expected changes, got ${answer.type}`);
    return { ms, bytes: Buffer.byteLength(response.text), answer, queries: recorder.queries };
  }

  /** The fastest of `RUNS`, with the calibration between them. */
  async function fastest(body: () => Record<string, unknown>) {
    const runs: Timed[] = [];
    const calibration: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      calibration.push(timeCalibration());
      runs.push(await timedPull(body()));
    }
    calibration.push(timeCalibration());
    const best = runs.reduce((a, b) => (b.ms < a.ms ? b : a));
    return { best, factor: slowdown(calibration) };
  }

  const largest = (queries: readonly SentQuery[]) => Math.max(...queries.map((query) => query.parameters));
  const count = (answer: Timed['answer'], entity: string) => answer.changes.filter((c) => c.entity === entity).length;

  let firstCursor = '';
  let held: { teams: string[]; projects: string[] } = { teams: [], projects: [] };

  it('first sync of 5,000 issues stays within the budget', async () => {
    const { best, factor } = await fastest(() => ({ cursor: null, held: { teams: [], projects: [] } }));
    const { answer } = best;
    firstCursor = answer.cursor;
    held = { teams: answer.bootstrap.teams, projects: answer.bootstrap.projects };

    expect(count(answer, 'issue')).toBe(ISSUES);
    expect(count(answer, 'issue_alias')).toBe(ISSUES);
    expect(count(answer, 'activity_event')).toBe(ISSUES);
    expect(count(answer, 'comment')).toBe(ISSUES / COMMENT_EVERY);
    expect(answer.bootstrap.projects).toHaveLength(PROJECTS);

    console.info(
      `[pull budget] first sync: ${ISSUES} issues, ${answer.changes.length} rows, ` +
        `${(best.bytes / 1024 / 1024).toFixed(2)} MB, ${best.ms.toFixed(0)} ms (fastest of ${RUNS}), ` +
        `${best.queries.length} statements, largest ${largest(best.queries)} parameters, slowdown ${factor.toFixed(2)}`,
    );
    expect(best.queries.length).toBeLessThanOrEqual(MAX_FIRST_SYNC_STATEMENTS);
    expect(largest(best.queries)).toBeLessThanOrEqual(MAX_PARAMETERS);
    expect(best.bytes).toBeLessThanOrEqual(answer.changes.length * BYTES_PER_ROW * BYTES_HEADROOM);
    expect(best.ms).toBeLessThanOrEqual(FIRST_SYNC_BUDGET * factor);
  }, 60_000);

  it('10 changes afterwards stay within the budget', async () => {
    expect(firstCursor).not.toBe('');
    const changed = await database.db
      .select({ id: issue.id })
      .from(issue)
      .where(eq(issue.projectId, projectIds[0] as string))
      .limit(10);
    await database.db.transaction(async (tx) => {
      await tx
        .update(issue)
        .set({ status: 'done' })
        .where(sql`${issue.id} = any(${sql.param(changed.map((row) => row.id))}::uuid[])`);
      await changes.upsert(
        tx,
        'issue',
        changed.map((row) => row.id),
      );
    });

    const { best, factor } = await fastest(() => ({ cursor: firstCursor, held }));
    console.info(
      `[pull budget] 10 changes: ${best.answer.changes.length} rows, ${best.bytes} bytes, ` +
        `${best.ms.toFixed(1)} ms (fastest of ${RUNS}), ${best.queries.length} statements, ` +
        `largest ${largest(best.queries)} parameters`,
    );
    expect(best.answer.changes.map((entry) => entry.id).sort()).toEqual(changed.map((row) => row.id).sort());
    expect(best.queries.length).toBeLessThanOrEqual(MAX_STATEMENTS);
    expect(largest(best.queries)).toBeLessThanOrEqual(MAX_PARAMETERS);
    expect(best.ms).toBeLessThanOrEqual(CATCH_UP_BUDGET * factor);
  }, 60_000);

  it('sends a fixed number of parameters for 5,000 changed rows and long held lists', async () => {
    const cursor = (await timedPull({ cursor: null, held: { teams: [], projects: [] } })).answer.cursor;
    const ids = (
      await database.db
        .select({ id: issue.id })
        .from(issue)
        .where(sql`${issue.projectId} = any(${sql.param(projectIds)}::uuid[])`)
    ).map((row) => row.id);
    await database.db.transaction((tx) => changes.upsert(tx, 'issue', ids));
    // Held ids the person can't see (deleted or never theirs) are purged: a long list must not grow a statement.
    const stale = Array.from(
      { length: 1_000 },
      (_, i) => `01939000-0000-7000-8000-${i.toString(16).padStart(12, '0')}`,
    );

    const { answer, queries } = await timedPull({
      cursor,
      held: { teams: held.teams, projects: [...held.projects, ...stale] },
    });
    expect(count(answer, 'issue')).toBe(ISSUES);
    expect(answer.purge.projects).toHaveLength(stale.length);
    console.info(
      `[pull budget] 5,000 changed issues: ${queries.length} statements, largest ${largest(queries)} parameters`,
    );
    expect(queries.length).toBeLessThanOrEqual(MAX_STATEMENTS);
    expect(largest(queries)).toBeLessThanOrEqual(MAX_PARAMETERS);
  }, 60_000);

  it('bootstraps every project for a client that holds none, with a fixed number of parameters', async () => {
    // Every visible project is newly visible to a client that holds none of them but has a cursor.
    const cursor = (await timedPull({ cursor: null, held: { teams: [], projects: [] } })).answer.cursor;
    const { answer, queries } = await timedPull({ cursor, held: { teams: held.teams, projects: [] } });
    expect(answer.bootstrap.projects).toHaveLength(PROJECTS);
    expect(count(answer, 'issue')).toBe(ISSUES);
    expect(largest(queries)).toBeLessThanOrEqual(MAX_PARAMETERS);
  }, 60_000);
});
