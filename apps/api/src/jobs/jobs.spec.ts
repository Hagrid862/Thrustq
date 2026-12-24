import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { Database, transaction } from '../database/database.js';
import { signInRequest } from '../database/schema.js';
import { notificationDigestJob } from '../notification-digest/digest.job.js';
import { hasTestDatabase, setupTestDatabase, type TestDatabase } from '../test/database.js';
import {
  createIssue,
  createNotification,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { sentEmails } from '../test/mail.js';
import { cleanupJob } from './cleanup.js';
import { cycleRolloverJob } from './cycle-rollover.js';
import { Jobs } from './jobs.js';
import { recurringIssuesJob } from './recurring-issues.js';

async function startApp(database: TestDatabase, env: Record<string, string> = {}) {
  const config = loadConfig({ NODE_ENV: 'test', JOBS_RUNNER: 'on', DATABASE_URL: database.url, ...env });
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG)
    .useValue(config)
    .compile();
  const app = configureApp(module.createNestApplication({ logger: false }));
  await app.init();
  return app;
}

/** Backends on the test database other than the harness's own connection, with what they last ran. */
async function appConnections(database: TestDatabase, harnessPid: number) {
  const { rows } = await database.db.execute<{ state: string; query: string }>(sql`
    select state, left(query, 80) as query from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and pid <> ${harnessPid}`);
  return rows;
}

async function eventually(check: () => Promise<boolean>, seconds = 10) {
  const deadline = Date.now() + seconds * 1000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await sleep(50);
  }
}

describe.runIf(hasTestDatabase)('background jobs in the API', { timeout: 20_000 }, () => {
  const database = setupTestDatabase();

  it('start with the API, schedule the cleanup from the configuration, and stop with it', async () => {
    const app = await startApp(database, { CLEANUP_CRON: '30 3 * * *', CLEANUP_TIME_ZONE: 'Europe/Warsaw' });
    const jobs = app.get(Jobs);
    expect(jobs.running).toBe(true);
    expect(await jobs.jobRunner?.queue.getSchedule(cleanupJob.name)).toMatchObject({
      cron: '30 3 * * *',
      timezone: 'Europe/Warsaw',
    });
    expect(await jobs.jobRunner?.queue.getQueue(cleanupJob.name)).toMatchObject({
      policy: 'singleton',
      retryLimit: 2,
    });

    await app.close();
    expect(jobs.running).toBe(false);
  });

  it('schedule the notification digest every 5 minutes, one run at a time', async () => {
    const app = await startApp(database);
    try {
      const jobs = app.get(Jobs);
      expect(await jobs.jobRunner?.queue.getSchedule(notificationDigestJob.name)).toMatchObject({
        cron: '*/5 * * * *',
        timezone: 'UTC',
      });
      expect(await jobs.jobRunner?.queue.getQueue(notificationDigestJob.name)).toMatchObject({
        policy: 'singleton',
        retryLimit: 0,
      });
    } finally {
      await app.close();
    }
  });

  it('schedule the cycle job every hour, one run at a time', async () => {
    const app = await startApp(database);
    try {
      const jobs = app.get(Jobs);
      expect(await jobs.jobRunner?.queue.getSchedule(cycleRolloverJob.name)).toMatchObject({
        cron: '7 * * * *',
        timezone: 'UTC',
      });
      expect(await jobs.jobRunner?.queue.getQueue(cycleRolloverJob.name)).toMatchObject({
        policy: 'singleton',
        retryLimit: 2,
      });
    } finally {
      await app.close();
    }
  });

  it('schedule the recurring issues every quarter of an hour, one run at a time', async () => {
    const app = await startApp(database);
    try {
      const jobs = app.get(Jobs);
      expect(await jobs.jobRunner?.queue.getSchedule(recurringIssuesJob.name)).toMatchObject({
        cron: '*/15 * * * *',
        timezone: 'UTC',
      });
      expect(await jobs.jobRunner?.queue.getQueue(recurringIssuesJob.name)).toMatchObject({ policy: 'singleton' });
    } finally {
      await app.close();
    }
  });

  it('send the digest when its job runs, and not again when it runs a second time', async () => {
    const app = await startApp(database);
    try {
      const jobs = app.get(Jobs);
      const db = app.get(Database).db;
      const workspace = await createWorkspace(db);
      const team = await createTeam(db, { workspaceId: workspace.id });
      const project = await createProject(db, { teamId: team.id });
      const person = await createUser(db);
      await createWorkspaceMember(db, { workspaceId: workspace.id, userId: person.id });
      await createTeamMember(db, { teamId: team.id, userId: person.id });
      const issue = await createIssue(db, { projectId: project.id });
      await createNotification(db, {
        userId: person.id,
        issueId: issue.id,
        type: 'assigned',
        createdAt: new Date(Date.now() - 20 * 60_000),
      });
      const sent = () => sentEmails(app).filter((message) => message.to === person.email).length;

      for (let run = 0; run < 2; run++) {
        const id = await transaction(db, (tx) => jobs.enqueue(tx, notificationDigestJob, {}));
        await eventually(
          async () =>
            (await jobs.jobRunner?.queue.findJobs(notificationDigestJob.name, { id }))?.[0]?.state === 'completed',
        );
      }

      expect(sent()).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('run the cleanup when it is enqueued, and a second run changes nothing', async () => {
    const app = await startApp(database);
    try {
      const jobs = app.get(Jobs);
      const db = app.get(Database).db;
      const email = `expired-${randomBytes(4).toString('hex')}@example.test`;
      await db.insert(signInRequest).values({
        email,
        tokenHash: randomBytes(32),
        codeHmac: randomBytes(32),
        expiresAt: sql`now() - interval '1 minute'` as never,
      });
      const left = async () => (await db.select().from(signInRequest)).filter((row) => row.email === email).length;

      for (let run = 0; run < 2; run++) {
        const id = await transaction(db, (tx) => jobs.enqueue(tx, cleanupJob, {}));
        await eventually(
          async () => (await jobs.jobRunner?.queue.findJobs(cleanupJob.name, { id }))?.[0]?.state === 'completed',
        );
        expect(await left()).toBe(0);
      }
    } finally {
      await app.close();
    }
  });

  it('start without a database (local development), and throw on enqueue', async () => {
    const config = loadConfig({ NODE_ENV: 'test' });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    const app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    const jobs = app.get(Jobs);
    expect(jobs.running).toBe(false);
    expect(() => jobs.enqueue(null as never, cleanupJob, {})).toThrow('No database configured');
    await app.close();
  });

  it('stay off with JOBS_RUNNER=off, the default under NODE_ENV=test', async () => {
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    const app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    const jobs = app.get(Jobs);
    expect(jobs.running).toBe(false);
    expect(() => jobs.enqueue(null as never, cleanupJob, {})).toThrow('JOBS_RUNNER is off');
    await app.close();
  });
});

// The harness drops each file's database `with (force)` right after its pools close. A connection the app left
// open, or one still closing, would be terminated ("terminating connection due to administrator command") and fail
// the run. So, again and again: a fresh database, the whole app with its job runner, a job, then the teardown.
describe.runIf(hasTestDatabase)('the test teardown with the job runner', () => {
  for (let round = 1; round <= 15; round++) {
    describe(`round ${round}`, () => {
      const database = setupTestDatabase();

      it('leaves no connection open once the app has closed', async () => {
        const [{ pid } = { pid: 0 }] = (await database.db.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`))
          .rows;
        const app: INestApplication = await startApp(database);
        const jobs = app.get(Jobs);
        await transaction(app.get(Database).db, (tx) => jobs.enqueue(tx, cleanupJob, {}));
        expect((await appConnections(database, pid)).length).toBeGreaterThan(0);

        // `close` resolves once every connection of the app's pools has ended on our side; the server may list a
        // backend for a moment longer while it exits, which a forced drop can't interrupt.
        await app.close();
        let left = await appConnections(database, pid);
        for (let wait = 0; left.length > 0 && wait < 40; wait++) {
          await sleep(25);
          left = await appConnections(database, pid);
        }
        expect(left).toEqual([]);
      });
    });
  }
});
