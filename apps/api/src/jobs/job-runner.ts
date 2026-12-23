import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { type Db as BossDb, fromDrizzle, PgBoss } from 'pg-boss';
import type { z } from 'zod';
import type { Transaction } from '../database/database.js';
import { captureError } from '../monitoring/monitoring.js';
import type { JobDefinition, JobHandler, JobSchedule } from './job.js';

/** The schema pg-boss keeps its tables in. Not ours: Drizzle never sees it (see `database/migrate.ts`). */
export const JOB_SCHEMA = 'pgboss';

/**
 * pg-boss on a pool we own, instead of the pool pg-boss would open itself: the API's connections stay in one pool,
 * and closing it waits for every connection (pg-boss's own close only waits 10 ms, which is how a test database got
 * dropped under a connection still closing). A statement pg-boss sends with an abort signal (a background index
 * migration it stops on `stop()`) runs on a client of its own, which an abort drops.
 */
export function poolAdapter(pool: pg.Pool): BossDb {
  return {
    async executeSql(text: string, values?: unknown[], options?: { signal?: AbortSignal; retire?: AbortSignal }) {
      const signals = [options?.signal, options?.retire].filter((signal): signal is AbortSignal => Boolean(signal));
      if (signals.length === 0) return pool.query(text, values);
      for (const signal of signals) signal.throwIfAborted();
      const client = await pool.connect();
      let released = false;
      const release = (error?: Error | boolean) => {
        if (released) return;
        released = true;
        client.release(error);
      };
      const drop = () => release(new Error('Statement aborted by the job runner stopping'));
      for (const signal of signals) signal.addEventListener('abort', drop, { once: true });
      // A socket dying mid-statement also rejects the statement, which is where it is handled.
      const ignore = () => {};
      client.on('error', ignore);
      try {
        return await client.query(text, values);
      } catch (error) {
        release(true);
        throw error;
      } finally {
        for (const signal of signals) signal.removeEventListener('abort', drop);
        client.removeListener('error', ignore);
        release();
      }
    },
    poolCounts: () => ({
      max: pool.options.max ?? 10,
      total: pool.totalCount,
      idle: pool.idleCount,
      waiting: pool.waitingCount,
    }),
  };
}

export interface JobRunnerLogger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface JobRunnerOptions {
  readonly logger: JobRunnerLogger;
  /** How long `stop()` lets running jobs finish before it fails them, so they are retried elsewhere. */
  readonly stopTimeoutSeconds: number;
  /** How often an idle worker looks for jobs. pg-boss's default is 2. */
  readonly pollingIntervalSeconds?: number;
  /** How often scheduled jobs are checked for being due. pg-boss's default is 30; the tests go faster. */
  readonly cronIntervalSeconds?: number;
}

interface Registration {
  readonly definition: JobDefinition;
  readonly handler: JobHandler<JobDefinition>;
  readonly schedule?: JobSchedule;
}

/**
 * The background job runner (ADR 0003): pg-boss in the API process. Modules register their jobs before `start()`;
 * `start()` installs or upgrades pg-boss's schema, creates a queue per job, starts a worker per job and writes the
 * schedules. Several API instances on one database share the queues: each job runs on one of them, and each
 * scheduled occurrence is sent once.
 */
export class JobRunner {
  private readonly registrations = new Map<string, Registration>();
  private readonly boss: PgBoss;
  private state: 'new' | 'running' | 'stopped' = 'new';

  constructor(
    pool: pg.Pool,
    private readonly options: JobRunnerOptions,
  ) {
    this.boss = new PgBoss({
      db: poolAdapter(pool),
      schema: JOB_SCHEMA,
      ...(options.cronIntervalSeconds ? { cronMonitorIntervalSeconds: options.cronIntervalSeconds } : {}),
    });
    // pg-boss reports failed maintenance and polling here and keeps going; unheard, 'error' would end the process.
    this.boss.on('error', (error) => {
      options.logger.error(`Job runner: ${error.message}`);
      captureError(error, { source: 'job_runner' });
    });
    this.boss.on('warning', (warning) => options.logger.warn(`Job runner: ${warning.message}`));
  }

  get running(): boolean {
    return this.state === 'running';
  }

  /** Adds a job and its handler, and for a job without a payload optionally a schedule. Only before `start()`. */
  register<Definition extends JobDefinition>(
    definition: Definition,
    handler: JobHandler<Definition>,
    schedule?: JobSchedule,
  ): void {
    if (this.state !== 'new') throw new Error(`Job "${definition.name}" registered after the runner started`);
    if (this.registrations.has(definition.name)) throw new Error(`Job "${definition.name}" registered twice`);
    if (schedule && !definition.payload.safeParse({}).success) {
      throw new Error(`Job "${definition.name}" is scheduled, so its payload must accept {}`);
    }
    this.registrations.set(definition.name, { definition, handler: handler as JobHandler<JobDefinition>, schedule });
  }

  async start(): Promise<void> {
    if (this.state !== 'new') throw new Error('The job runner starts once');
    // A few attempts: during a deploy the database may be busy with another instance's schema upgrade.
    await this.boss.start({ attempts: 3 });
    this.state = 'running';
    try {
      for (const { definition, handler, schedule } of this.registrations.values()) {
        await this.createOrUpdateQueue(definition);
        await this.boss.work<unknown>(
          definition.name,
          {
            batchSize: 1,
            perJobResults: true,
            ...(this.options.pollingIntervalSeconds
              ? { pollingIntervalSeconds: this.options.pollingIntervalSeconds }
              : {}),
          },
          async ([job]) => {
            if (!job) return [];
            const parsed = definition.payload.safeParse(job.data);
            if (!parsed.success) {
              // Retrying can't fix a payload, so the job fails at once instead of three times.
              this.options.logger.error(`Job ${definition.name} ${job.id}: invalid payload, not run`);
              return [{ id: job.id, status: 'deadletter', output: { error: 'invalid payload' } }];
            }
            // A throw fails the attempt; pg-boss retries it by the job's retry policy.
            try {
              await handler(parsed.data, { id: job.id, retryCount: job.retryCount, signal: job.signal });
            } catch (error) {
              captureError(error, { source: 'job', job: definition.name });
              throw error;
            }
            return [{ id: job.id, status: 'completed' }];
          },
        );
        if (schedule) {
          // A sixth field is seconds: pg-boss then sends every occurrence instead of at most one a minute.
          const precision = schedule.cron.trim().split(/\s+/).length === 6 ? 'second' : 'minute';
          await this.boss.schedule(definition.name, schedule.cron, {}, { tz: schedule.timeZone, precision });
        } else await this.boss.unschedule(definition.name);
      }
    } catch (error) {
      await this.stop();
      throw error;
    }
    this.options.logger.log(`Job runner started: ${[...this.registrations.keys()].join(', ') || 'no jobs'}`);
  }

  /**
   * Stops fetching, lets running jobs finish for up to `stopTimeoutSeconds`, then fails the rest so another instance
   * retries them. Leaves the pool open: its owner closes it afterwards.
   */
  async stop(): Promise<void> {
    if (this.state !== 'running') {
      this.state = 'stopped';
      return;
    }
    this.state = 'stopped';
    await this.boss.stop({ graceful: true, close: false, timeout: this.options.stopTimeoutSeconds * 1000 });
    this.options.logger.log('Job runner stopped');
  }

  /**
   * Adds a job in the caller's transaction (ADR 0003): it exists only if the transaction commits, and a worker can't
   * see it before. The payload is validated here, so a bad one fails the caller, not the worker. Returns the job id.
   */
  async enqueue<Definition extends JobDefinition>(
    tx: Transaction,
    definition: Definition,
    payload: z.input<Definition['payload']>,
  ): Promise<string> {
    if (!this.registrations.has(definition.name)) throw new Error(`Job "${definition.name}" is not registered`);
    if (this.state !== 'running') throw new Error('The job runner is not running');
    const data = definition.payload.parse(payload) as object;
    const id = await this.boss.send(definition.name, data, { db: fromDrizzle(tx, sql) });
    if (!id) throw new Error(`Job "${definition.name}" was not created`);
    return id;
  }

  /** pg-boss itself, for tests that look at jobs. */
  get queue(): PgBoss {
    return this.boss;
  }

  private async createOrUpdateQueue(definition: JobDefinition) {
    const options = {
      retryLimit: definition.retry.limit,
      retryDelay: definition.retry.delaySeconds,
      retryBackoff: definition.retry.backoff,
      expireInSeconds: definition.timeoutSeconds,
    };
    // A policy is fixed when the queue is created; the retry policy follows the code on every start.
    if (await this.boss.getQueue(definition.name)) await this.boss.updateQueue(definition.name, options);
    else await this.boss.createQueue(definition.name, { ...options, policy: definition.concurrency });
  }
}
