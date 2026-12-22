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

// Migrations 0030 (#608) and 0031 (#615) run while the API writes. Each case is one open transaction that takes locks
// in the way of a migration: neither of the two may fail. Pending migrations share one transaction, so 0031 is run
// both behind 0030, as production gets it, and alone.
describe.runIf(config).each([
  ['migrations 0030 and 0031', 30],
  ['migration 0031 alone', 31],
])('%s beside open writes', { timeout: 60_000 }, (_name, firstPending) => {
  const adminUrl = config?.adminUrl ?? '';
  const prefix = `thrustq_test_${randomBytes(6).toString('hex')}`;
  const made: string[] = [];
  let folder: string;

  const [user, workspace, team, project, issue, notification, comment] = [1, 2, 3, 4, 5, 6, 7].map(
    (n) => `00000000-0000-7000-8000-00000000000${n}`,
  );

  const create = async (name: string, template?: string) => {
    made.push(name);
    await withAdminConnection(adminUrl, (client) =>
      client.query(`create database "${name}"${template ? ` template "${template}"` : ''}`),
    );
    return databaseUrl(adminUrl, name);
  };

  // A database at the schema before the first pending migration, with one issue, one comment and one notification.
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
          values ('${notification}', '${workspace}', '${user}', '${issue}', 'commented', '${user}');`);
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

  const storeResult = `insert into client_mutation_result (client_id, mutation_id, user_id, name, outcome, result)
    values (gen_random_uuid(), gen_random_uuid(), '${user}', 'api.request', 'applied', '{}')`;
  const writeIssue = `update issue set title = title where id = '${issue}'`;
  // A push reads the stored results before it writes anything.
  const readResults = 'select 1 from client_mutation_result';
  const addComment = `insert into comment (id, issue_id, author_id, body)
    values (gen_random_uuid(), '${issue}', '${user}', 'Another')`;
  const editComment = `update comment set body = 'Edited' where id = '${comment}'`;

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
  });
});
