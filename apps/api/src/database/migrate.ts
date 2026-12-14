// Applies the committed SQL migrations in `apps/api/migrations`, then installs or upgrades pg-boss's own schema
// (`pgboss`, ADR 0003 background jobs).
// Runs as `pnpm --filter @thrustq/api migrate` (Node strips the types), in the production image as
// `node dist/database/migrate.js` (Railway's pre-deploy step), and from the test harness.
// Only package imports here, so Node can run this file from source.
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { PgBoss } from 'pg-boss';

/** Same relative path from `src/database` and from `dist/database`. */
export const migrationsFolder = fileURLToPath(new URL('../../migrations', import.meta.url));

/**
 * The schema pg-boss keeps its tables in, `JOB_SCHEMA` in `jobs/job-runner.ts` (repeated here: this file imports
 * only packages). Drizzle doesn't know it: `drizzle.config.ts` reads only `schema.ts`, so `db:generate` and the
 * migrations-match-schema check never see pg-boss's tables.
 */
const JOB_SCHEMA = 'pgboss';

/**
 * Applies every migration not applied yet, all in one transaction (recorded in `drizzle.__drizzle_migrations`).
 * Then creates pg-boss's schema, or upgrades it to the installed pg-boss version, by starting pg-boss once without
 * workers or schedules. pg-boss does this under an advisory lock, so two at once are safe; the API does it again
 * when it starts, so a database that skipped this step still works.
 */
export async function applyMigrations(databaseUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  // Resolves when every connection has closed, which `pool.end()` doesn't wait for: the test harness copies this
  // database as a template right after, and PostgreSQL refuses while anyone is still connected.
  const closed: Promise<unknown>[] = [];
  // A failed statement rejects its query; an idle connection that drops must not crash the process.
  pool.on('error', () => {});
  pool.on('connect', (client) => closed.push(new Promise((resolve) => client.once('end', resolve))));
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder });
    await installJobSchema(pool);
  } finally {
    await pool.end();
    await Promise.all(closed);
  }
}

async function installJobSchema(pool: pg.Pool): Promise<void> {
  const boss = new PgBoss({
    db: { executeSql: (text, values) => pool.query(text, values) },
    schema: JOB_SCHEMA,
    supervise: false,
    schedule: false,
    registerInstance: false,
  });
  let failure: Error | undefined;
  boss.on('error', (error) => {
    failure ??= error;
  });
  await boss.start();
  await boss.stop({ graceful: false, close: false });
  if (failure) throw failure;
}

if (import.meta.main) {
  // A standalone entry point: config.ts can't be imported when Node runs this file from source, so it reads the
  // one variable it needs itself.
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('migrate: DATABASE_URL is not set');
    process.exit(1);
  }
  try {
    await applyMigrations(url);
    console.log('migrate: the database is up to date');
  } catch (error) {
    // The message names the failing statement, never the connection string.
    console.error('migrate: failed', error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
