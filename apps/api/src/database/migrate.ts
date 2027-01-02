// Applies the committed SQL migrations in `apps/api/migrations`, each in a transaction of its own, then fills in the
// data they leave to fill, and installs or upgrades pg-boss's own schema (`pgboss`, ADR 0003 background jobs).
// Runs as `pnpm --filter @thrustq/api migrate` (Node strips the types), in the production image as
// `node dist/database/migrate.js` (Railway's pre-deploy step), and from the test harness.
// Only package imports here, so Node can run this file from source.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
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

/** Where a finished backfill is recorded, beside Drizzle's record of the applied migrations. */
export const BACKFILL_TABLE = 'drizzle.__thrustq_backfill';
/** The record of `backfillSearchText`. The health check reports `pending` until it is there. */
export const SEARCH_BACKFILL = 'search-text';

/**
 * How long a migration waits for a lock before it gives up and is run again. Longer than PostgreSQL's
 * `deadlock_timeout` (1 s), after which an autovacuum in the way makes room.
 */
const LOCK_TIMEOUT_MS = 2000;
/** How long one migration is tried for its locks before the step fails. */
const MIGRATION_DEADLINE_MS = 60_000;
const RETRY_PAUSE_SECONDS = 0.05;
/** PostgreSQL's `lock_not_available` and `deadlock_detected`: the transaction can simply be run again. */
const LOCK_FAILURES = new Set(['55P03', '40P01']);

type LockMode = 'access exclusive' | 'share row exclusive' | 'share';

/**
 * The tables a migration locks against writes, for one that locks more than one, by its tag. They are locked before its
 * first statement: the first is waited for and the others are not (`nowait`), so the migration never waits while it
 * holds a lock that a write of the running API needs, and can't be part of a deadlock. Name the busiest table first.
 * `migrate-locks.spec.ts` fails for a migration that is missing here (0030 and 0031 take their locks in their own SQL).
 */
export const MIGRATION_LOCKS: Readonly<Record<string, readonly (readonly [table: string, mode: LockMode])[]>> = {
  '0029_webhook-backpressure': [
    ['public.webhook', 'access exclusive'],
    ['public.webhook_delivery', 'access exclusive'],
  ],
  '0033_add-webhook-destination-owners': [
    ['public.webhook', 'access exclusive'],
    ['public."user"', 'share row exclusive'],
  ],
  '0035_search-by-workspace': [
    ['public.issue_search', 'access exclusive'],
    ['public.comment_search', 'access exclusive'],
  ],
  '0037_add-project-overview-milestones-updates': [
    ['public.issue', 'access exclusive'],
    ['public.change', 'access exclusive'],
    ['public.activity_event', 'access exclusive'],
    ['public.project', 'access exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
  ],
  // In the order a write takes them: the issue first and its change log rows last.
  '0038_add-comment-threads-and-reactions': [
    ['public.issue', 'share row exclusive'],
    ['public.comment', 'access exclusive'],
    ['public.activity_event', 'access exclusive'],
    ['public.notification', 'access exclusive'],
    ['public.notification_preference', 'access exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  '0039_add-github-integration': [
    ['public.issue', 'share row exclusive'],
    ['public.team', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  '0041_add-pictures': [
    ['public."user"', 'access exclusive'],
    ['public.workspace', 'access exclusive'],
  ],
  '0043_add-favorites': [
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  '0044_issue-lifecycle': [
    ['public.issue', 'access exclusive'],
    ['public.team', 'access exclusive'],
    ['public.activity_event', 'access exclusive'],
    ['public."user"', 'share row exclusive'],
  ],
  '0046_cycle-parity': [
    ['public.team', 'access exclusive'],
    ['public.cycle', 'access exclusive'],
  ],
  '0047_add-estimates': [
    ['public.issue', 'access exclusive'],
    ['public.team', 'access exclusive'],
    ['public.activity_event', 'access exclusive'],
  ],
  // The team, the project and the workspace before the change log, the order a write takes them.
  '0048_issue-templates': [
    ['public.team', 'share row exclusive'],
    ['public.project', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  '0049_add-attachments': [
    ['public.issue', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
  ],
  '0050_inbox-snooze-reminders': [
    ['public.issue', 'share row exclusive'],
    ['public.notification', 'access exclusive'],
    ['public.notification_preference', 'access exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  // Sign-in writes the account before its session.
  '0051_web-push': [
    ['public.notification', 'access exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.session', 'share row exclusive'],
  ],
  '0053_add-sentry-integration': [
    ['public.issue', 'share row exclusive'],
    ['public.project', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
  ],
  // The issue first (the busiest, so it is the one waited for), the change log last.
  '0054_team-statuses': [
    ['public.issue', 'access exclusive'],
    ['public.team', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  '0055_add-initiatives': [
    ['public.project', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  // The views it drops come last, so they are not waited for: a request that reads one holds the view while it waits for
  // the tables behind it, and the drop waiting for the view in turn would be a deadlock. Locking a view locks the tables
  // behind it too (`project`, `project_member` and `team_member` among them), so those must also be free at that moment.
  '0056_team-access-and-roles': [
    ['public.workspace_member', 'access exclusive'],
    ['public.team', 'access exclusive'],
    ['public.invitation', 'access exclusive'],
    ['public.visible_project', 'access exclusive'],
    ['public.visible_team', 'access exclusive'],
  ],
  '0057_triage-sla': [
    ['public.issue', 'access exclusive'],
    ['public.team', 'access exclusive'],
    ['public.team_status', 'access exclusive'],
    ['public.group_collapse', 'access exclusive'],
  ],
  // The project first (an issue create writes it, so it is the one waited for), the change log last.
  '0058_add-documents': [
    ['public.project', 'share row exclusive'],
    ['public.team', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.attachment', 'access exclusive'],
    ['public.favorite', 'access exclusive'],
    ['public.change', 'access exclusive'],
  ],
  // The issue first, the change log last.
  '0059_add-planning-gaps': [
    ['public.issue', 'access exclusive'],
    ['public.milestone', 'access exclusive'],
    ['public.project', 'share row exclusive'],
    ['public.project_update', 'share row exclusive'],
    ['public.team_status', 'share row exclusive'],
    ['public.issue_template', 'access exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  '0061_add-dashboards': [
    ['public.team', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  '0062_api-token-workspace': [
    ['public.api_token', 'access exclusive'],
    ['public.workspace', 'share row exclusive'],
  ],
  // In the order of 0029, which locks the same two.
  '0063_webhook-resource-events': [
    ['public.webhook', 'access exclusive'],
    ['public.webhook_delivery', 'access exclusive'],
  ],
  // The initiative, the document and the team before the change log, the order a write takes them.
  '0064_initiatives-documents-notifications': [
    ['public.initiative', 'access exclusive'],
    ['public.document', 'share row exclusive'],
    ['public.favorite', 'access exclusive'],
    ['public.notification_preference', 'access exclusive'],
    ['public.team', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  // The issue notifications first: more is written there than for pages and settings.
  '0065_notification-archive': [
    ['public.notification', 'access exclusive'],
    ['public.page_notification', 'access exclusive'],
  ],
  '0066_pull-request-notifications': [
    ['public.notification', 'access exclusive'],
    ['public.notification_preference', 'access exclusive'],
  ],
  // Indexes only.
  '0067_add-workspace-cycle-indexes': [
    ['public.activity_event', 'share'],
    ['public.issue_relation', 'share'],
    ['public.saved_view', 'share'],
    ['public.project_update', 'share'],
    ['public.project_update_comment', 'share'],
    ['public.project_update_reaction', 'share'],
    ['public.initiative_update', 'share'],
    ['public.initiative_project', 'share'],
    ['public.milestone', 'share'],
    ['public.cycle', 'share'],
    ['public.team_status', 'share'],
  ],
  // The issue first (an import's link points at it), then what the two new tables' keys name.
  '0069_add-issue-import': [
    ['public.issue', 'share row exclusive'],
    ['public.project', 'share row exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
  ],
  // The GitHub App: new columns, and the new tables' foreign keys.
  '0070_github-app': [
    ['public.project', 'share row exclusive'],
    ['public.team', 'share row exclusive'],
    ['public.issue', 'share row exclusive'],
    ['public.comment', 'access exclusive'],
    ['public.issue_git_link', 'access exclusive'],
    ['public.github_pull_request', 'access exclusive'],
    ['public.workspace', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
    ['public.change', 'access exclusive'],
  ],
  // The tables the new one's keys name.
  '0071_add-push-devices': [
    ['public.api_token', 'share row exclusive'],
    ['public."user"', 'share row exclusive'],
  ],
};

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
const BACKFILL_BATCH = 50;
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
  // Set after the first pass, which takes as long as there are rows.
  let deadline: number | undefined;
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
    deadline ??= Date.now() + BACKFILL_DEADLINE_MS;
    if (Date.now() > deadline) throw new Error('Open writes kept rows from the search backfill');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  // Now, not when autovacuum gets to it: the statistics the search's plan depends on, and the entries the trigram
  // indexes still keep aside, which every search would read through.
  for (const table of written) await pool.query(`vacuum analyze public.${table}`);
}

/**
 * Runs one migration and records it, in one transaction. When it can't get a lock in time, it lets go of everything
 * and is run again, so the writes it was in the way of go on.
 */
async function applyMigration(client: pg.PoolClient, migration: Migration): Promise<void> {
  const deadline = Date.now() + MIGRATION_DEADLINE_MS;
  for (;;) {
    try {
      await client.query('begin');
      await client.query(`set local lock_timeout = ${LOCK_TIMEOUT_MS}`);
      let wait = true;
      for (const [table, mode] of MIGRATION_LOCKS[migration.tag] ?? []) {
        await client.query(`lock table ${table} in ${mode} mode${wait ? '' : ' nowait'}`);
        wait = false;
      }
      for (const statement of migration.statements) await client.query(statement);
      await client.query('insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)', [
        migration.hash,
        migration.when,
      ]);
      await client.query('commit');
      return;
    } catch (error) {
      // A lost connection fails this too: the first error is the one to report.
      await client.query('rollback').catch(() => {});
      const { code, message } = error as { code?: string; message?: string };
      if (!LOCK_FAILURES.has(code ?? '') || Date.now() > deadline) {
        throw new Error(`Migration ${migration.tag} was not applied: ${message}`, { cause: error });
      }
    }
    // Paused in the database, where the wait shows in `pg_stat_activity`.
    await client.query(`select pg_sleep(${RETRY_PAUSE_SECONDS})`);
  }
}

interface Migration {
  tag: string;
  /** When it was generated, which is how an applied one is recorded. */
  when: number;
  hash: string;
  statements: string[];
}

function shippedMigrations(folder: string): Migration[] {
  const journal = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8')) as { entries: { tag: string }[] };
  return readMigrationFiles({ migrationsFolder: folder }).map((migration, index) => ({
    tag: journal.entries[index]?.tag ?? '',
    when: migration.folderMillis,
    hash: migration.hash,
    statements: migration.sql,
  }));
}

/**
 * Applies every migration of `folder` not applied yet, oldest first, each in a transaction of its own (recorded in
 * `drizzle.__drizzle_migrations`, as Drizzle's migrator records them). So a migration never waits while it holds the
 * locks of an earlier one, and one that fails leaves the earlier ones applied: the next run goes on from there.
 */
export async function migrateSchema(pool: pg.Pool, folder: string = migrationsFolder): Promise<void> {
  const migrations = shippedMigrations(folder);
  const client = await pool.connect();
  try {
    // One run at a time: a second one waits here, holding nothing, and then finds the work done.
    await client.query("select pg_advisory_lock(hashtextextended('thrustq:migrate', 0))");
    await client.query(`
      create schema if not exists drizzle;
      create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint);
      create table if not exists ${BACKFILL_TABLE} (name text primary key, completed_at timestamptz not null default now())`);
    const { rows } = await client.query<{ last: string | null }>(
      'select max(created_at) as last from drizzle.__drizzle_migrations',
    );
    const last = Number(rows[0]?.last ?? 0);
    for (const migration of migrations) {
      if (migration.when > last) await applyMigration(client, migration);
    }
  } finally {
    // Closing the connection ends its session, and the advisory lock with it.
    client.release(true);
  }
}

/**
 * Applies the migrations (`migrateSchema`), then fills in the search's folded texts (`backfillSearchText`) and records
 * that it did. Then creates pg-boss's schema, or upgrades it to the installed pg-boss version, by starting pg-boss once
 * without workers or schedules. pg-boss does this under an advisory lock, so two at once are safe; the API does it again
 * when it starts, so a database that skipped this step still works.
 */
export async function applyMigrations(databaseUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5000 });
  // Resolves when every connection has closed, which `pool.end()` doesn't wait for: the test harness copies this
  // database as a template right after, and PostgreSQL refuses while anyone is still connected.
  const closed: Promise<unknown>[] = [];
  // A failed statement rejects its query; a connection that drops, idle or not, must not crash the process.
  pool.on('error', () => {});
  pool.on('connect', (client) => {
    client.on('error', () => {});
    closed.push(new Promise((resolve) => client.once('end', resolve)));
  });
  try {
    await migrateSchema(pool);
    await backfillSearchText(pool);
    await pool.query(`insert into ${BACKFILL_TABLE} (name) values ($1) on conflict (name) do nothing`, [
      SEARCH_BACKFILL,
    ]);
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
    // The message names the migration, never the connection string.
    console.error('migrate: failed', error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
