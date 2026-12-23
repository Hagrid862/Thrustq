import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { fromDrizzle } from 'pg-boss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { transaction } from '../database/database.js';
import { user } from '../database/schema.js';
import { captureError } from '../monitoring/monitoring.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { defineJob, type JobDefinition, type JobHandler, type JobSchedule } from './job.js';
import { JobRunner } from './job-runner.js';

vi.mock('../monitoring/monitoring.js', () => ({ captureError: vi.fn() }));

const greet = defineJob({
  name: 'test.greet',
  payload: z.strictObject({ userId: z.uuid() }),
  retry: { limit: 2, delaySeconds: 0, backoff: false },
  timeoutSeconds: 60,
  concurrency: 'standard',
});

// One queue per test: the file's tests share a database, and so pg-boss's queues.
let queues = 0;
const freshGreet = () => defineJob({ ...greet, name: `test.greet-${++queues}` });

const silent = { log: () => {}, warn: () => {}, error: () => {} };

/** Polls `check` until it holds, for up to `seconds`. */
async function eventually(check: () => boolean | Promise<boolean>, seconds = 10) {
  const deadline = Date.now() + seconds * 1000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await sleep(50);
  }
}

describe.runIf(hasTestDatabase)('the job runner', { timeout: 20_000 }, () => {
  const database = setupTestDatabase();
  const runners: JobRunner[] = [];

  // Stopped before the harness closes the pools and drops the database.
  afterEach(async () => {
    await Promise.all(runners.splice(0).map((runner) => runner.stop()));
  });

  async function startRunner(
    jobs: { definition: JobDefinition; handler: JobHandler<JobDefinition>; schedule?: JobSchedule }[],
    options: { stopTimeoutSeconds?: number; cronIntervalSeconds?: number; logger?: typeof silent } = {},
  ) {
    const runner = new JobRunner(database.openPool(2), {
      logger: options.logger ?? silent,
      stopTimeoutSeconds: options.stopTimeoutSeconds ?? 5,
      pollingIntervalSeconds: 0.5,
      cronIntervalSeconds: options.cronIntervalSeconds,
    });
    for (const job of jobs) runner.register(job.definition, job.handler, job.schedule);
    runners.push(runner);
    await runner.start();
    return runner;
  }

  const jobsOf = (runner: JobRunner, name: string) => runner.queue.findJobs(name);

  it('reports a handler that throws, under the job’s name, and still fails the job', async () => {
    const greet = freshGreet();
    const failure = new Error('handler failed');
    const runner = await startRunner([
      {
        definition: greet,
        handler: async () => {
          throw failure;
        },
      },
    ]);
    await transaction(database.db, async (tx) => {
      const row = await createUser(tx);
      await runner.enqueue(tx, greet, { userId: row.id });
    });

    await eventually(async () => (await jobsOf(runner, greet.name))[0]?.state === 'failed');
    expect(captureError).toHaveBeenCalledWith(failure, { source: 'job', job: greet.name });
  });

  it('runs a job enqueued in a committed transaction, with its validated payload', async () => {
    const greet = freshGreet();
    const handler = vi.fn(async () => {});
    const runner = await startRunner([{ definition: greet, handler }]);
    const person = await transaction(database.db, async (tx) => {
      const row = await createUser(tx);
      await runner.enqueue(tx, greet, { userId: row.id });
      return row;
    });

    await eventually(() => handler.mock.calls.length === 1);
    expect(handler).toHaveBeenCalledWith({ userId: person.id }, expect.objectContaining({ retryCount: 0 }));
    await eventually(async () => (await jobsOf(runner, greet.name))[0]?.state === 'completed');
  });

  it('has no job when the transaction that enqueued it rolls back', async () => {
    const greet = freshGreet();
    const handler = vi.fn(async () => {});
    const runner = await startRunner([{ definition: greet, handler }]);
    const before = await database.db.select().from(user);

    let jobId = '';
    const failing = transaction(database.db, async (tx) => {
      const row = await createUser(tx);
      jobId = await runner.enqueue(tx, greet, { userId: row.id });
      // The job is in the transaction that made it, and no worker can see it before the commit...
      expect(await runner.queue.findJobs(greet.name, { id: jobId, db: fromDrizzle(tx, sql) })).toHaveLength(1);
      expect(await runner.queue.findJobs(greet.name, { id: jobId })).toEqual([]);
      throw new Error('boom');
    });
    await expect(failing).rejects.toThrow('boom');

    // ...and gone with it: not stored, never run.
    expect(jobId).not.toBe('');
    expect(await runner.queue.findJobs(greet.name, { id: jobId })).toEqual([]);
    expect(await database.db.select().from(user)).toEqual(before);
    await sleep(1500);
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses an invalid payload when enqueueing, so nothing is stored', async () => {
    const greet = freshGreet();
    const runner = await startRunner([{ definition: greet, handler: async () => {} }]);
    const enqueue = transaction(database.db, (tx) => runner.enqueue(tx, greet, { userId: 'not-a-uuid' }));
    await expect(enqueue).rejects.toThrow();
    expect(await jobsOf(runner, greet.name)).toEqual([]);
  });

  it('refuses a job that was never registered', async () => {
    const runner = await startRunner([]);
    await expect(
      transaction(database.db, (tx) => runner.enqueue(tx, greet, { userId: crypto.randomUUID() })),
    ).rejects.toThrow('not registered');
  });

  it('fails a stored job with an invalid payload at once, without running or retrying it', async () => {
    const greet = freshGreet();
    const handler = vi.fn(async () => {});
    const runner = await startRunner([{ definition: greet, handler }]);
    const id = await runner.queue.send(greet.name, { userId: 'not-a-uuid' });

    await eventually(async () => (await runner.queue.findJobs(greet.name, { id: id ?? '' }))[0]?.state === 'failed');
    const [job] = await runner.queue.findJobs(greet.name, { id: id ?? '' });
    expect(job?.retryCount).toBe(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it('retries a failing handler by the job’s retry policy', async () => {
    const greet = freshGreet();
    const attempts: number[] = [];
    const handler: JobHandler<JobDefinition> = async (_payload, { retryCount }) => {
      attempts.push(retryCount);
      if (retryCount < 2) throw new Error('not yet');
    };
    const runner = await startRunner([{ definition: greet, handler }]);
    await transaction(database.db, (tx) => runner.enqueue(tx, greet, { userId: crypto.randomUUID() }));

    await eventually(async () => (await jobsOf(runner, greet.name))[0]?.state === 'completed', 15);
    expect(attempts).toEqual([0, 1, 2]);
  });

  it('lets a running job finish when it stops', async () => {
    const greet = freshGreet();
    let finished = false;
    const runner = await startRunner([
      {
        definition: greet,
        handler: async () => {
          await sleep(700);
          finished = true;
        },
      },
    ]);
    await transaction(database.db, (tx) => runner.enqueue(tx, greet, { userId: crypto.randomUUID() }));
    await eventually(async () => (await jobsOf(runner, greet.name))[0]?.state === 'active');

    await runner.stop();
    expect(finished).toBe(true);
    expect((await jobsOf(runner, greet.name))[0]?.state).toBe('completed');
  });

  it('releases a job still running at the stop timeout, for a retry, and aborts its signal', async () => {
    const greet = freshGreet();
    let signal: AbortSignal | undefined;
    const runner = await startRunner(
      [
        {
          definition: greet,
          handler: async (_payload, context) => {
            signal = context.signal;
            await sleep(5000, undefined, { signal: context.signal }).catch(() => {});
          },
        },
      ],
      { stopTimeoutSeconds: 1 },
    );
    await transaction(database.db, (tx) => runner.enqueue(tx, greet, { userId: crypto.randomUUID() }));
    await eventually(async () => (await jobsOf(runner, greet.name))[0]?.state === 'active');

    const started = Date.now();
    await runner.stop();
    expect(Date.now() - started).toBeLessThan(4000);
    expect(signal?.aborted).toBe(true);
    // Failed with retries left: another instance picks it up.
    expect((await jobsOf(runner, greet.name))[0]?.state).toBe('retry');
  });

  it('sends each scheduled occurrence once, and runs it once, with two runners on one database', async () => {
    const tick = defineJob({
      name: 'test.tick',
      payload: z.strictObject({}),
      retry: { limit: 0, delaySeconds: 0, backoff: false },
      timeoutSeconds: 60,
      concurrency: 'singleton',
    });
    const runs: string[] = [];
    // Every 2 seconds, and each runner checks for due occurrences every second.
    const schedule = { cron: '*/2 * * * * *', timeZone: 'UTC' };
    const started = Date.now();
    const [first] = await Promise.all(
      ['a', 'b'].map((name) =>
        startRunner(
          [{ definition: tick, handler: async (_payload, { id }) => void runs.push(`${name}:${id}`), schedule }],
          { cronIntervalSeconds: 1 },
        ),
      ),
    );

    await eventually(() => runs.length >= 3, 15);
    const jobs = await (first as JobRunner).queue.findJobs(tick.name);
    const elapsed = (Date.now() - started) / 1000;
    // One job per occurrence: two runners each sending would make about twice as many.
    expect(jobs.length).toBeLessThanOrEqual(Math.ceil(elapsed / 2) + 1);
    // Each job ran on one of the runners, once.
    const ran = runs.map((run) => run.split(':')[1]);
    expect(new Set(ran).size).toBe(ran.length);
    expect(jobs.filter((job) => job.state === 'completed').every((job) => ran.includes(job.id))).toBe(true);
  });

  it('checks registrations: once, before start, and a schedule only for a job without a payload', async () => {
    const runner = new JobRunner(database.openPool(1), { logger: silent, stopTimeoutSeconds: 1 });
    runner.register(greet, async () => {});
    expect(() => runner.register(greet, async () => {})).toThrow('registered twice');
    const other = defineJob({ ...greet, name: 'test.other' });
    expect(() => runner.register(other, async () => {}, { cron: '* * * * *', timeZone: 'UTC' })).toThrow(
      'payload must accept {}',
    );
    runners.push(runner);
    await runner.start();
    expect(() => runner.register(defineJob({ ...greet, name: 'test.late' }), async () => {})).toThrow(
      'after the runner started',
    );
  });

  it('refuses a job name pg-boss would not take', () => {
    expect(() => defineJob({ ...greet, name: 'Bad Name' })).toThrow('Invalid job name');
  });
});
