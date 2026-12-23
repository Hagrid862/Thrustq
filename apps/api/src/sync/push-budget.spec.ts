import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { pushResponseSchema } from '@thrustq/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { issue } from '../database/schema.js';
import { writeSeed } from '../seed/seed.js';
import { generateSeed, type SeedData } from '../seed/seed-data.js';
import { recordQueries, slowdown, timeCalibration } from '../test/budget.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';

// The push budget of #487: one mutation a push, through the real endpoint, against the seeded workspace of 1,000
// issues (`../seed`), by its owner. The method and the numbers are in docs/guides/performance.md ("Push budget").
//
// Two things are held, per kind of mutation:
// - the number of statements, which doesn't depend on the machine: no more than the budget's;
// - p50 and p95 of the request's time. A limit in ms alone would fail on a slow or busy runner, so every round also
//   times a baseline, in a block before its pushes: a transaction of about as many statements as a push, straight to
//   the same database, with no code of the app in it. A budget is held by the fastest of several rounds, the one load
//   disturbed least, and stretched when the fastest round of the baseline, or the CPU calibration
//   (`../test/budget.ts`), is slower than on the reference machine, at most `MAX_FACTOR` times. The rounds follow each
//   other within seconds, so a stall of the machine or the database can cover all of them: while a budget is not held,
//   more rounds run, apart in time, up to `MAX_ROUNDS`. Code that got slower is slow in every one of them.

const ROUNDS = 5;
const MAX_ROUNDS = 10;
/** Before each round after `ROUNDS`, so that the extra ones don't fall into the same stall. */
const PAUSE_MS = 2_000;
const SAMPLES = 20;
const WARM_UP = 5;
/** Statements of the baseline's transaction besides `begin` and `commit`: indexed reads and one write. */
const BASELINE_READS = 26;
/** The baseline's p50 and p95 in ms where the budgets were set (the guide says which machine and how loaded). */
const BASELINE_REFERENCE = { p50: 4, p95: 6 };
/** The most a budget is stretched: a time over this many budgets fails, however slow the baseline is. */
const MAX_FACTOR = 3;

/** The budget of each kind: ms on the reference machine, and the statements of one push, whatever the machine. */
const BUDGETS = {
  'issue.set_status': { p50: 35, p95: 50, statements: 29 },
  'comment.create': { p50: 30, p95: 50, statements: 31 },
  'issue.create': { p50: 30, p95: 50, statements: 43 },
} as const;

type Kind = keyof typeof BUDGETS;

/** Nearest rank: the p95 of 20 samples is the 19th, so one slow sample in a round changes nothing. */
function percentile(times: readonly number[], share: number): number {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.ceil(share * sorted.length) - 1] as number;
}

let counter = 0;
const uuid7 = () => `0193f900-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('push budget: a seeded workspace', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let data: SeedData;
  let ownerId: string;
  /**
   * Issues somebody else created, so there is somebody to tell, the longer path: a change to one notifies them, and
   * `issue.create` assigns its new issue to them. Each sample takes its own.
   */
  let targets: SeedData['issues'][number][];

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();

    data = generateSeed();
    await writeSeed(database.db, data);
    // What the bulk load leaves for the database to do is done now, not in the middle of a measurement: the
    // statistics its plans need, and the writing out of the pages.
    await database.db.execute(sql`vacuum analyze`);
    await database.db.execute(sql`checkpoint`);
    ownerId = data.workspaceMembers.find((member) => member.role === 'owner')?.userId as string;
    targets = data.issues.filter((row) => row.creatorId !== ownerId);
    await database.db.execute(sql`create table push_budget_baseline (id bigint generated always as identity, n int)`);
  }, 120_000);

  afterAll(() => app?.close());

  const argsOf: Record<Kind, () => Record<string, unknown>> = {
    'issue.set_status': () => {
      const target = takeTarget();
      return { issue_id: target.id, status: target.status === 'done' ? 'todo' : 'done' };
    },
    'comment.create': () => ({ id: uuid7(), issue_id: takeTarget().id, body: 'A comment of the push budget.' }),
    'issue.create': () => {
      const target = takeTarget();
      return {
        id: uuid7(),
        project_id: target.projectId,
        title: 'An issue of the push budget',
        assignee_id: target.creatorId,
      };
    },
  };

  function takeTarget() {
    const target = targets.pop();
    if (!target) throw new Error('the seed has too few issues for the samples');
    return target;
  }

  /** One push of one mutation: its time and how many statements it sent. */
  async function push(name: Kind) {
    const body = {
      protocol_version: 1,
      workspace_id: data.workspace.id,
      client_id: uuid7(),
      mutations: [{ mutation_id: uuid7(), name, args: argsOf[name]() }],
    };
    const recorder = recordQueries();
    let response: request.Response;
    let ms: number;
    try {
      const start = performance.now();
      response = await request(app.getHttpServer()).post('/api/sync/push').set(TEST_USER_HEADER, ownerId).send(body);
      ms = performance.now() - start;
    } finally {
      // A failed request must not leave the spy on.
      recorder.stop();
    }
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error(`expected results, got ${parsed.type}`);
    expect(parsed.results[0]?.status, JSON.stringify(parsed.results)).toBe('applied');
    return { ms, statements: recorder.queries.length };
  }

  /** What the database and the driver cost on this machine right now, in ms, for about as many round trips as a push. */
  async function timeBaseline(): Promise<number> {
    const id = data.issues[0]?.id as string;
    const start = performance.now();
    await database.db.transaction(async (tx) => {
      for (let read = 0; read < BASELINE_READS; read++) {
        await tx.execute(sql`select id from ${issue} where id = ${id}`);
      }
      // A write, so the commit waits for the disk as a push's does.
      await tx.execute(sql`insert into push_budget_baseline (n) values (1)`);
    });
    return performance.now() - start;
  }

  /**
   * `SAMPLES` baselines and then as many pushes. In two blocks, not alternated: a push that allocates a lot leaves
   * garbage whose collection would slow the baseline behind it, and so stretch its own budget.
   */
  async function round(name: Kind) {
    const baseline: number[] = [];
    for (let sample = 0; sample < SAMPLES; sample++) baseline.push(await timeBaseline());
    const times: number[] = [];
    let statements = 0;
    for (let sample = 0; sample < SAMPLES; sample++) {
      const sent = await push(name);
      times.push(sent.ms);
      statements = Math.max(statements, sent.statements);
    }
    return { times, baseline, statements };
  }

  it.each(Object.keys(BUDGETS) as Kind[])(
    '%s stays within its push budget',
    async (name) => {
      for (let i = 0; i < WARM_UP; i++) {
        await push(name);
        await timeBaseline();
      }
      const rounds: Awaited<ReturnType<typeof round>>[] = [];
      const calibration = [timeCalibration()];
      const measure = async () => {
        rounds.push(await round(name));
        calibration.push(timeCalibration());
      };

      /** The fastest round's percentile, and the same over the fastest baseline, which says how slow the machine is. */
      const held = (share: number, reference: number) => {
        const raw = Math.min(...rounds.map((r) => percentile(r.times, share)));
        const base = Math.min(...rounds.map((r) => percentile(r.baseline, share)));
        const factor = Math.min(MAX_FACTOR, Math.max(slowdown(calibration), base / reference));
        return { raw, base, factor, normalized: raw / factor };
      };
      const times = () => ({
        p50: held(0.5, BASELINE_REFERENCE.p50),
        p95: held(0.95, BASELINE_REFERENCE.p95),
      });
      const overBudget = () => {
        const { p50, p95 } = times();
        return p50.normalized > BUDGETS[name].p50 || p95.normalized > BUDGETS[name].p95;
      };
      for (let i = 0; i < ROUNDS; i++) await measure();
      while (rounds.length < MAX_ROUNDS && overBudget()) {
        await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
        await measure();
      }

      const { p50, p95 } = times();
      const statements = Math.max(...rounds.map((r) => r.statements));
      const line = (label: string, time: typeof p50) =>
        `${label} ${time.raw.toFixed(1)} ms (baseline ${time.base.toFixed(1)} ms, factor ${time.factor.toFixed(2)}, ` +
        `held as ${time.normalized.toFixed(1)} ms)`;
      console.info(
        `[push budget] ${name}: ${line('p50', p50)}, ${line('p95', p95)}, best of ${rounds.length} rounds of ${SAMPLES}, ` +
          `${statements} statements`,
      );
      expect(statements).toBeLessThanOrEqual(BUDGETS[name].statements);
      expect(p50.normalized).toBeLessThanOrEqual(BUDGETS[name].p50);
      expect(p95.normalized).toBeLessThanOrEqual(BUDGETS[name].p95);
    },
    120_000,
  );
});
