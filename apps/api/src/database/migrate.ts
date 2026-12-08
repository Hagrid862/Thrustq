// Applies the committed SQL migrations in `apps/api/migrations`.
// Runs as `pnpm --filter @thrustq/api migrate` (Node strips the types), in the production image as
// `node dist/database/migrate.js` (Railway's pre-deploy step), and from the test harness.
// Only package imports here, so Node can run this file from source.
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Same relative path from `src/database` and from `dist/database`. */
export const migrationsFolder = fileURLToPath(new URL('../../migrations', import.meta.url));

/** Applies every migration not applied yet, all in one transaction. Applied ones are recorded in `drizzle.__drizzle_migrations`. */
export async function applyMigrations(databaseUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder });
  } finally {
    await pool.end();
  }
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
