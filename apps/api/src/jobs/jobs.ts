import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleDestroy,
} from '@nestjs/common';
import pg from 'pg';
import type { z } from 'zod';
import { CONFIG, type Config } from '../config/config.js';
import { type Transaction, trackConnections } from '../database/database.js';
import type { JobDefinition, JobHandler, JobSchedule } from './job.js';
import { JobRunner } from './job-runner.js';

/**
 * Background jobs for the rest of the API (ADR 0003: pg-boss, the worker inside the API process).
 *
 * - A module declares a job with `defineJob` and registers its handler in its own `onModuleInit`:
 *   `jobs.register(sendInvitationEmail, (payload) => …)`.
 * - It enqueues inside the transaction of the write that needs it: `jobs.enqueue(tx, sendInvitationEmail, { … })`.
 *   The job exists only if that transaction commits.
 *
 * The runner starts once every module has registered (`onApplicationBootstrap`) and stops first on shutdown
 * (`onModuleDestroy`: running jobs finish, writing through `Database`, whose pool closes later in
 * `onApplicationShutdown`). Without DATABASE_URL (local development only), or with JOBS_RUNNER=off (the default
 * under NODE_ENV=test, so the API's many test apps don't each run pg-boss), nothing runs and `enqueue` throws.
 *
 * pg-boss's own polling and maintenance run on a small pool of their own, so they never take a connection a request
 * needs. Handlers use `Database` like any other code.
 */
@Injectable()
export class Jobs implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown {
  private readonly runner: JobRunner | null;
  private readonly pool: { end(): Promise<void> } | null;
  /** Why nothing runs, or null when the runner is on. */
  private readonly off: string | null;

  constructor(@Inject(CONFIG) config: Config) {
    const url = config.DATABASE_URL;
    this.off = !url
      ? 'No database configured: set DATABASE_URL'
      : config.JOBS_RUNNER === 'off'
        ? 'JOBS_RUNNER is off'
        : null;
    if (this.off || !url) {
      this.runner = null;
      this.pool = null;
      return;
    }
    const pool = new pg.Pool({ connectionString: url, max: JOBS_POOL_SIZE, connectionTimeoutMillis: 5000 });
    // An idle connection that drops must not crash the process; pg-boss reports failed statements itself.
    pool.on('error', () => {});
    this.pool = trackConnections(pool);
    this.runner = new JobRunner(pool, {
      logger: new Logger('Jobs'),
      stopTimeoutSeconds: config.JOBS_STOP_TIMEOUT_SECONDS,
    });
  }

  /** Whether the runner is working: started, and not stopped. */
  get running(): boolean {
    return this.runner?.running ?? false;
  }

  register<Definition extends JobDefinition>(
    definition: Definition,
    handler: JobHandler<Definition>,
    schedule?: JobSchedule,
  ): void {
    this.runner?.register(definition, handler, schedule);
  }

  enqueue<Definition extends JobDefinition>(
    tx: Transaction,
    definition: Definition,
    payload: z.input<Definition['payload']>,
  ): Promise<string> {
    if (!this.runner) throw new Error(`Background jobs can't be enqueued: ${this.off}`);
    return this.runner.enqueue(tx, definition, payload);
  }

  /** The runner, for tests that look at the queue. */
  get jobRunner(): JobRunner | null {
    return this.runner;
  }

  async onApplicationBootstrap() {
    await this.runner?.start();
  }

  async onModuleDestroy() {
    await this.runner?.stop();
  }

  /** Resolves once every connection of the runner's pool has closed. */
  async onApplicationShutdown() {
    await this.pool?.end();
  }
}

/** Connections of pg-boss's pool: polling, maintenance and schedules, all short statements. */
export const JOBS_POOL_SIZE = 2;

@Global()
@Module({ providers: [Jobs], exports: [Jobs] })
export class JobsModule {}
