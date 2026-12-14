import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, inject } from 'vitest';
import { createDb, type Db } from '../database/database.js';
import { createPool, databaseUrl, withAdminConnection } from './postgres.js';

/** False when DATABASE_URL is not set locally. Use with `describe.runIf(hasTestDatabase)`. CI always has one. */
export const hasTestDatabase = inject('testDatabase') !== null;

export interface TestDatabase {
  /** Connection string of this file's database, for code that opens its own connection (the Nest app). */
  readonly url: string;
  readonly db: Db;
  /**
   * Another pool on this database, for tests that need more connections than `db` has. The harness closes it:
   * don't create a `pg.Pool` or `pg.Client` on `url` yourself.
   */
  openPool(max: number): pg.Pool;
}

/**
 * Gives the calling test file its own database, copied from the migrated template, and drops it afterwards.
 * Call it once at the top of a file or `describe`. The file's tests share the database, so make rows they create
 * unique (the factories do) or clean up in the test. Other test files never see them.
 */
export function setupTestDatabase(): TestDatabase {
  const config = inject('testDatabase');
  let state: { url: string; db: Db; name: string } | undefined;
  const pools: ReturnType<typeof createPool>[] = [];
  const openPool = (url: string, max: number) => {
    const opened = createPool(url, max);
    pools.push(opened);
    return opened.pool;
  };

  beforeAll(async () => {
    if (!config) throw new Error('No test database: guard the suite with `describe.runIf(hasTestDatabase)`');
    const name = `thrustq_test_${randomBytes(6).toString('hex')}`;
    await withAdminConnection(config.adminUrl, (client) =>
      client.query(`create database "${name}" template "${config.template}"`),
    );
    const url = databaseUrl(config.adminUrl, name);
    state = { url, db: createDb(openPool(url, 4)), name };
  });

  afterAll(async () => {
    if (!config || !state) return;
    // Every connection is closed before the drop, which would otherwise terminate it.
    const closing = await Promise.allSettled(pools.map((opened) => opened.close()));
    const { name } = state;
    await withAdminConnection(config.adminUrl, (client) =>
      client.query(`drop database if exists "${name}" with (force)`),
    );
    // Rethrown after the drop, so a failed connection doesn't leave the database behind.
    for (const result of closing) if (result.status === 'rejected') throw result.reason;
  });

  const current = () => {
    if (!state) throw new Error('The test database is ready in tests and hooks, not when the file is loaded');
    return state;
  };
  return {
    get url() {
      return current().url;
    },
    get db() {
      return current().db;
    },
    openPool(max) {
      return openPool(current().url, max);
    },
  };
}
