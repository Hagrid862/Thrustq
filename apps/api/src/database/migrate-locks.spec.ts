import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { databaseUrl, withAdminConnection } from '../test/postgres.js';
import { applyMigrations, migrationsFolder } from './migrate.js';

const config = inject('testDatabase');

// The migrations since 0025 (#631) run while the API writes. Each case is one open transaction that takes locks in the
// way of a migration: neither of the two may fail. It runs once from 0026, what production applies in one deploy, and
// from later ones that lock more than one table, so that each of those meets every case too.
describe.runIf(config).each([
  ['every migration from 0026 on', 26],
  ['every migration from 0029 on', 29],
  ['every migration from 0030 on', 30],
  ['every migration from 0031 on', 31],
  ['every migration from 0035 on', 35],
  ['every migration from 0037 on', 37],
  ['every migration from 0038 on', 38],
  ['every migration from 0041 on', 41],
])('%s, beside open writes', { timeout: 60_000 }, (_name, firstPending) => {
  const adminUrl = config?.adminUrl ?? '';
  const prefix = `thrustq_test_${randomBytes(6).toString('hex')}`;
  const made: string[] = [];
  let folder: string;

  const [user, workspace, team, project, issue, notification, comment, webhook, delivery] = [
    1, 2, 3, 4, 5, 6, 7, 8, 9,
  ].map((n) => `00000000-0000-7000-8000-00000000000${n}`);

  const create = async (name: string, template?: string) => {
    made.push(name);
    await withAdminConnection(adminUrl, (client) =>
      client.query(`create database "${name}"${template ? ` template "${template}"` : ''}`),
    );
    return databaseUrl(adminUrl, name);
  };

  // A database at the schema before the first pending migration, with a row of each table the cases write.
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'thrustq-migrations-'));
    await cp(migrationsFolder, folder, { recursive: true });
    const journalPath = join(folder, 'meta/_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { idx: number }[] };
    journal.entries = journal.entries.filter((entry) => entry.idx < firstPending);
    await writeFile(journalPath, JSON.stringify(journal));

    const url = await create(`${prefix}_base`);
    const pool = new pg.Pool({ connectionString: url, max: 1 });
    const closed = new Promise((resolve) => pool.once('connect', (client) => client.once('end', resolve)));
    try {
      await migrate(drizzle({ client: pool }), { migrationsFolder: folder });
      await pool.query(`
        insert into "user" (id, email, name) values ('${user}', 'locks@example.test', 'Locks');
        insert into workspace (id, name, slug) values ('${workspace}', 'Locks', 'locks');
        begin;
        set constraints all deferred;
        insert into team (id, workspace_id, name, default_project_id)
          values ('${team}', '${workspace}', 'Team', '${project}');
        insert into project (id, workspace_id, team_id, name, prefix, access)
          values ('${project}', '${workspace}', '${team}', 'Project', 'LOCK', 'public');
        commit;
        insert into issue (id, project_id, number, title, creator_id)
          values ('${issue}', '${project}', 1, 'Issue', '${user}');
        insert into comment (id, issue_id, author_id, body) values ('${comment}', '${issue}', '${user}', 'Comment');
        insert into notification (id, workspace_id, user_id, issue_id, type, actor_id)
          values ('${notification}', '${workspace}', '${user}', '${issue}', 'commented', '${user}');
        insert into webhook (id, workspace_id, created_by, url, events, secret_encrypted)
          values ('${webhook}', '${workspace}', '${user}', 'https://example.test/hook', '{issue.created}', '\\x01');
        insert into webhook_delivery (id, webhook_id, event_id, event_type, attempt)
          values ('${delivery}', '${webhook}', gen_random_uuid(), 'issue.created', 1);`);
    } finally {
      await pool.end();
      await closed;
    }
  });

  afterAll(async () => {
    await withAdminConnection(adminUrl, async (client) => {
      for (const name of made) await client.query(`drop database if exists "${name}" with (force)`);
    });
    if (folder) await rm(folder, { recursive: true, force: true });
  });

  /** How many deadlocks the database has had. Every backend has reported its own once it is gone. */
  const deadlocks = (name: string) =>
    withAdminConnection(adminUrl, async (client) => {
      await expect
        .poll(async () => (await client.query('select 1 from pg_stat_activity where datname = $1', [name])).rowCount)
        .toBe(0);
      const { rows } = await client.query<{ deadlocks: string }>(
        'select deadlocks from pg_stat_database where datname = $1',
        [name],
      );
      return Number(rows[0]?.deadlocks);
    });

  const storeResult = `insert into client_mutation_result (client_id, mutation_id, user_id, name, outcome, result)
    values (gen_random_uuid(), gen_random_uuid(), '${user}', 'api.request', 'applied', '{}')`;
  const writeIssue = `update issue set title = title where id = '${issue}'`;
  // A new title, unlike an unchanged one, is written to the search's folded texts too.
  const renameIssue = `update issue set title = 'Renamed' where id = '${issue}'`;
  // A push reads the stored results before it writes anything.
  const readResults = 'select 1 from client_mutation_result';
  const addComment = `insert into comment (id, issue_id, author_id, body)
    values (gen_random_uuid(), '${issue}', '${user}', 'Another')`;
  const editComment = `update comment set body = 'Edited' where id = '${comment}'`;
  // The table lock a change log row takes. Only the change writer writes the log itself (change-writer.spec.ts).
  const addChange = 'lock table change in row exclusive mode';
  const writeWebhook = `update webhook set consecutive_failures = 0 where id = '${webhook}'`;
  const writeDelivery = `update webhook_delivery set duration_ms = 1 where id = '${delivery}'`;
  const addDelivery = `insert into webhook_delivery (webhook_id, event_id, event_type, attempt)
    values ('${webhook}', gen_random_uuid(), 'issue.created', 1)`;
  const writeUser = `update "user" set name = 'Renamed' where id = '${user}'`;

  // A request of its own, not the transaction the migration waits for: it locks the view, then queues for the table
  // behind the migration, which drops that view (0056).
  it('lets a read of a view through, one that queues behind the migration', async () => {
    const name = `${prefix}_${made.length}`;
    const url = await create(name, `${prefix}_base`);
    const holder = new pg.Client({ connectionString: url });
    const reader = new pg.Client({ connectionString: url });
    await Promise.all([holder.connect(), reader.connect()]);
    const queuedFor = (lock: string) =>
      expect
        .poll(
          async () => {
            const { rowCount } = await holder.query(
              `select 1 from pg_locks where not granted and relation = 'workspace_member'::regclass and mode = $1`,
              [lock],
            );
            return rowCount;
          },
          { timeout: 30_000, interval: 5 },
        )
        .toBeGreaterThan(0);
    try {
      await holder.query('begin');
      await holder.query('select 1 from workspace_member');
      const migration = applyMigrations(url).then(
        () => 'migrated',
        (error: unknown) => String((error as Error).cause ?? error),
      );
      await queuedFor('AccessExclusiveLock');
      const read = reader.query('select count(*) from visible_project').then(
        () => 'read',
        (error: unknown) => String((error as Error).message),
      );
      await queuedFor('AccessShareLock');
      await holder.query('commit');
      expect(await Promise.all([read, migration])).toEqual(['read', 'migrated']);
    } finally {
      await Promise.all([holder.end(), reader.end()]);
    }
    expect(await deadlocks(name)).toBe(0);
  });

  it.each([
    ['a keyed API write, its claim first and then the issue', [storeResult], [writeIssue]],
    ['a push, the issue first and then its stored result', [readResults, writeIssue], [storeResult]],
    [
      'notification.mark_read, which reads the notification and then writes it',
      [readResults, `select * from notification where id = '${notification}'`],
      [`update notification set read_at = now() where id = '${notification}'`, storeResult],
    ],
    ['comment.create, the comment first and then the issue', [readResults, addComment], [writeIssue, storeResult]],
    ['comment.edit, the issue first and then the comment', [readResults, writeIssue], [editComment, storeResult]],
    ['a write without a stored result, the issue and then a comment', [writeIssue], [addComment]],
    ['a write, the issue first and then its change log row', [readResults, writeIssue], [addChange, storeResult]],
    ['a delivery result, the delivery first and then its webhook', [writeDelivery], [writeWebhook]],
    ['a new delivery, the webhook first and then the delivery', [writeWebhook], [addDelivery]],
    ['a profile change, the user first and then a webhook', [writeUser], [writeWebhook]],
    ['a new title and then a comment', [renameIssue], [addComment]],
    ['a comment and then a new title', [editComment], [renameIssue]],
  ])('lets both through: %s', async (_case, before, after) => {
    const name = `${prefix}_${made.length}`;
    const url = await create(name, `${prefix}_base`);
    const writer = new pg.Client({ connectionString: url });
    await writer.connect();
    try {
      await writer.query('begin');
      for (const statement of before) await writer.query(statement);
      let settled = false;
      const migration = applyMigrations(url).then(
        () => 'migrated',
        (error: unknown) => String((error as Error).cause ?? error),
      );
      void migration.then(() => {
        settled = true;
      });
      // Until the migration waits for this transaction, on a lock or between two tries, or is through.
      await expect
        .poll(
          async () => {
            if (settled) return true;
            const { rows } = await withAdminConnection(adminUrl, (client) =>
              client.query(
                `select 1 from pg_stat_activity
                  where datname = $1 and (wait_event_type = 'Lock' or wait_event = 'PgSleep')
                    and pid <> $2`,
                [name, (writer as unknown as { processID: number }).processID],
              ),
            );
            return rows.length > 0;
          },
          { timeout: 30_000, interval: 10 },
        )
        .toBe(true);

      for (const statement of after) await writer.query(statement);
      await writer.query('commit');
      expect(await migration).toBe('migrated');
    } finally {
      await writer.end();
    }
    // Not even one the migration would have got over by running again: the other side could as well be the write.
    expect(await deadlocks(name)).toBe(0);
  });
});
