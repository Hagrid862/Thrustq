import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { Database } from './database.js';
import { applyMigrations } from './migrate.js';

// The tests run in order: each takes more of the migration records away.
describe.runIf(hasTestDatabase)('migrationState', () => {
  const database = setupTestDatabase();
  let subject: Database;

  beforeAll(() => {
    subject = new Database(loadConfig({ NODE_ENV: 'test', DATABASE_URL: database.url }));
  });
  afterAll(() => subject.onApplicationShutdown());

  it('is current on a migrated database, also with a record this build does not ship', async () => {
    await database.db.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('later', 1)`);
    expect(await subject.migrationState()).toBe('current');
  });

  it('is pending when the search texts have not been filled in', async () => {
    await database.db.execute(sql`delete from drizzle.__thrustq_backfill`);
    expect(await subject.migrationState()).toBe('pending');
    await applyMigrations(database.url);
    expect(await subject.migrationState()).toBe('current');
  });

  it('is pending when a shipped migration is not recorded', async () => {
    await database.db.execute(
      sql`delete from drizzle.__drizzle_migrations
          where created_at = (select max(created_at) from drizzle.__drizzle_migrations)`,
    );
    expect(await subject.migrationState()).toBe('pending');
  });

  it('is pending on a database that was never migrated', async () => {
    await database.db.execute(sql`drop table drizzle.__drizzle_migrations`);
    expect(await subject.migrationState()).toBe('pending');
  });

  it('is unknown without a database', async () => {
    expect(await new Database(loadConfig({ NODE_ENV: 'test' })).migrationState()).toBe('unknown');
  });
});
