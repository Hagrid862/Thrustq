import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { withAdminConnection } from '../test/postgres.js';
import { Database, type Transaction } from './database.js';

/** The most connections `Database`'s pool opens (`pg`'s default). */
const POOL_SIZE = 10;

describe.runIf(hasTestDatabase)('a lost database connection', () => {
  const database = setupTestDatabase();
  let subject: Database;

  beforeAll(() => {
    subject = new Database(loadConfig({ NODE_ENV: 'test', DATABASE_URL: database.url }));
  });
  afterAll(() => subject.onApplicationShutdown());

  const backendPid = async (tx: Transaction) => {
    const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    return rows[0]?.pid as number;
  };
  const terminate = (pid: number) =>
    withAdminConnection(database.url, async (client) => {
      await client.query('select pg_terminate_backend($1, 5000)', [pid]);
    });
  const expectUsable = async () => {
    for (let round = 0; round <= POOL_SIZE; round++) {
      const { rows } = await subject.transaction((tx) => tx.execute<{ one: number }>(sql`select 1 as one`));
      expect(rows).toEqual([{ one: 1 }]);
    }
  };

  // Vitest fails the run on an uncaught exception, so these also show that the process hears of the loss.
  it('between two statements of a transaction fails the transaction only', async () => {
    const work = subject.transaction(async (tx) => {
      await terminate(await backendPid(tx));
      // Long enough for this process to read that the connection has closed.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await tx.execute(sql`select 1`);
    });
    await expect(work).rejects.toThrow();
    await expectUsable();
  });

  it('during a statement of a transaction fails the transaction only', async () => {
    const work = subject.transaction(async (tx) => {
      const pid = await backendPid(tx);
      await Promise.all([tx.execute(sql`select pg_sleep(30)`), terminate(pid)]);
    });
    await expect(work).rejects.toThrow();
    await expectUsable();
  });

  it('during a snapshot read fails the read only', async () => {
    const work = subject.snapshot(async (tx) => {
      await terminate(await backendPid(tx));
      await new Promise((resolve) => setTimeout(resolve, 100));
      await tx.execute(sql`select 1`);
    });
    await expect(work).rejects.toThrow();
    await expectUsable();
  });

  it('at the start of a transaction returns the connection to the pool', async () => {
    // More failures than the pool has connections: one kept each time would leave none.
    for (let round = 0; round <= POOL_SIZE; round++) {
      const query = vi
        .spyOn(pg.Client.prototype, 'query')
        .mockImplementationOnce(() => Promise.reject(new Error('Connection terminated unexpectedly')) as never);
      try {
        await expect(subject.transaction(async () => {})).rejects.toThrow();
      } finally {
        query.mockRestore();
      }
    }
    await expectUsable();
  });
});
