// `pnpm --filter @thrustq/api seed`: fills an empty local database with a seeded workspace (#219, docs/guides/setup.md,
// "Seed data"). Compiled with the API and run as `node dist/seed/main.js`: it imports the schema, which Node can't run
// from source. Never runs in production.
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { createDb } from '../database/database.js';
import { user, workspace } from '../database/schema.js';
import { seedDatabase } from './seed.js';
import { DEFAULT_SEED_OPTIONS, SEED_WORKSPACE_SLUG, seedEmail } from './seed-data.js';

/** Hosts a `--reset` may empty: the machine you are sitting at, and the Compose service. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'db']);

/** Set by Railway in every service of every environment: a database reached from there is not a local one. */
const HOSTED_MARKERS = ['RAILWAY_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_PROJECT_ID', 'RAILWAY_SERVICE_ID'];

/** Why the seed must not run with this environment, or null when it may. */
export function refusalFor(env: Readonly<Record<string, string | undefined>>): string | null {
  if (env.NODE_ENV === 'production') return 'Refusing to seed: NODE_ENV is production.';
  const hosted = HOSTED_MARKERS.find((name) => env[name]);
  if (hosted) return `Refusing to seed: ${hosted} is set, so this is a hosted environment.`;
  return null;
}

/** Why `--reset` must not empty this database, or null when it may. */
export function resetRefusalFor(databaseUrl: string): string | null {
  const url = URL.parse(databaseUrl);
  // `pg` takes `?host=` over the host of the URL, so every host the URL names must be a local one.
  const hosts = [url?.hostname ?? '', ...(url?.searchParams.getAll('host') ?? [])];
  const host = hosts.find((name) => !LOCAL_HOSTS.has(name));
  if (!url || host !== undefined) {
    return `Refusing --reset: ${host || 'this host'} is not a local database (localhost, 127.0.0.1 or db).`;
  }
  return null;
}

function fail(message: string): never {
  console.error(`seed: ${message}`);
  process.exit(1);
}

async function main() {
  const { values } = parseArgs({
    options: {
      seed: { type: 'string', default: String(DEFAULT_SEED_OPTIONS.seed) },
      issues: { type: 'string', default: String(DEFAULT_SEED_OPTIONS.issues) },
      reset: { type: 'boolean', default: false },
    },
  });
  const seed = Number(values.seed);
  const issues = Number(values.issues);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    fail('--seed must be a whole number from 0 to 4294967295');
  if (!Number.isInteger(issues) || issues < 0 || issues > 100_000)
    fail('--issues must be a whole number from 0 to 100000');

  const refusal = refusalFor(process.env);
  if (refusal) fail(refusal);
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL is not set');
  if (values.reset) {
    const resetRefusal = resetRefusalFor(url);
    if (resetRefusal) fail(resetRefusal);
  }

  const pool = new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 5000 });
  pool.on('error', () => {});
  try {
    const db = createDb(pool);
    if (values.reset) {
      // Every row belongs to a workspace or a user, so the cascade reaches them all. pg-boss's schema stays.
      await db.execute(sql`truncate table ${workspace}, ${user} cascade`);
      console.log('seed: emptied the database');
    }
    const started = performance.now();
    const counts = await seedDatabase(db, { seed, issues });
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`seed: wrote workspace "${SEED_WORKSPACE_SLUG}" in ${seconds} s (seed ${seed})`);
    console.log(
      `seed: ${counts.issues} issues, ${counts.comments} comments, ${counts.activityEvents} activity entries`,
    );
    console.log(`seed: ${counts.cycles} cycles, ${counts.relations} relations, ${counts.notifications} notifications`);
    console.log(
      `seed: ${counts.users} people, ${counts.teams} teams, ${counts.projects} projects, ${counts.labels} labels`,
    );
    console.log(
      `seed: sign in as ${seedEmail(0)} (the owner), or ${seedEmail(1)} for a member; the code is in the API log`,
    );
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    // The message names the failing statement, never the connection string.
    // Drizzle wraps a driver error: the cause says what failed (`connect ECONNREFUSED …`) and never holds the URL.
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
    fail(`${error instanceof Error ? error.message : String(error)}${cause}`);
  }
}
