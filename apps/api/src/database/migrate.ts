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
 * The folded texts of the search (#615) for the rows that were there before their triggers: the issues, then the
 * comments. `from` is the source table, locked a batch at a time.
 */
const SEARCH_TEXTS = [
  {
    from: 'issue',
    into: 'issue_search',
    key: 'issue_id',
    columns: 'title, description',
    values: 'public.thrustq_fold(batch.title), public.thrustq_fold(left(batch.description, 50000))',
  },
  {
    from: 'comment',
    into: 'comment_search',
    key: 'comment_id',
    columns: 'issue_id, body',
    values: 'batch.issue_id, public.thrustq_fold(batch.body)',
  },
] as const;

/** How many rows one backfill transaction holds locked: a write of one of them waits at most that long. */
const BACKFILL_BATCH = 200;
/** How long the backfill goes back for rows that open writes hold before it gives up. */
const BACKFILL_DEADLINE_MS = 5 * 60_000;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * Writes the missing rows of the search's folded texts, in transactions of one batch each, so the running API keeps
 * writing. A batch locks its source rows and skips those a write holds: it never waits for a row, so it can't be part
 * of a deadlock, and no write can change a row between its read and its insert. A skipped row is taken on a later
 * pass, after everything else. With nothing missing (every run but the first) it is one anti-join per table.
 */
async function backfillSearchText(pool: pg.Pool): Promise<void> {
  const deadline = Date.now() + BACKFILL_DEADLINE_MS;
  const written = new Set<string>();
  let left = true;
  while (left) {
    left = false;
    for (const { from, into, key, columns, values } of SEARCH_TEXTS) {
      const missing = `not exists (select 1 from public.${into} done where done.${key} = source.id)`;
      let after: string = NIL_UUID;
      for (;;) {
        const { rows } = await pool.query<{ id: string }>(
          `with batch as (
             select source.* from public."${from}" source
             where source.id > $1 and ${missing}
             order by source.id limit ${BACKFILL_BATCH}
             for no key update of source skip locked
           ), added as (
             insert into public.${into} (${key}, ${columns}) select batch.id, ${values} from batch
             on conflict (${key}) do nothing
           )
           select id from batch order by id desc`,
          [after],
        );
        const [last] = rows;
        if (!last) break;
        after = last.id;
        written.add(into);
      }
      const skipped = await pool.query(`select 1 from public."${from}" source where ${missing} limit 1`);
      if (skipped.rows.length > 0) left = true;
    }
    if (!left) break;
    if (Date.now() > deadline) throw new Error('Open writes kept rows from the search backfill');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  // Now, not when autovacuum gets to it: the statistics the search's plan depends on, and the entries the trigram
  // indexes still keep aside, which every search would read through.
  for (const table of written) await pool.query(`vacuum analyze public.${table}`);
}

/**
 * Applies every migration not applied yet, all in one transaction (recorded in `drizzle.__drizzle_migrations`).
 * Then fills in the search's folded texts (`backfillSearchText`), and creates pg-boss's schema, or upgrades it to the
 * installed pg-boss version, by starting pg-boss once without workers or schedules. pg-boss does this under an advisory
 * lock, so two at once are safe; the API does it again when it starts, so a database that skipped this step still works.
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
    await backfillSearchText(pool);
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
