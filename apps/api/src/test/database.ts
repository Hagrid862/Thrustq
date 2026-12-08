import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, inject } from 'vitest';
import { createDb, type Db } from '../database/database.js';
import { databaseUrl, withAdminConnection } from './postgres.js';

/** False when DATABASE_URL is not set locally. Use with `describe.runIf(hasTestDatabase)`. CI always has one. */
export const hasTestDatabase = inject('testDatabase') !== null;

export interface TestDatabase {
  /** Connection string of this file's database, for code that opens its own connection (the Nest app). */
  readonly url: string;
  readonly db: Db;
}

/**
 * Gives the calling test file its own database, copied from the migrated template, and drops it afterwards.
 * Call it once at the top of a file or `describe`. The file's tests share the database, so make rows they create
 * unique (the factories do) or clean up in the test. Other test files never see them.
 */
export function setupTestDatabase(): TestDatabase {
  const config = inject('testDatabase');
  let state: { url: string; pool: pg.Pool; db: Db; name: string } | undefined;

  beforeAll(async () => {
    if (!config) throw new Error('No test database: guard the suite with `describe.runIf(hasTestDatabase)`');
    const name = `thrustq_test_${randomBytes(6).toString('hex')}`;
    await withAdminConnection(config.adminUrl, (client) =>
      client.query(`create database "${name}" template "${config.template}"`),
    );
    const url = databaseUrl(config.adminUrl, name);
    const pool = new pg.Pool({ connectionString: url, max: 4 });
    state = { url, pool, db: createDb(pool), name };
  });

  afterAll(async () => {
    if (!config || !state) return;
    await state.pool.end();
    const { name } = state;
    await withAdminConnection(config.adminUrl, (client) =>
      client.query(`drop database if exists "${name}" with (force)`),
    );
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
  };
}
