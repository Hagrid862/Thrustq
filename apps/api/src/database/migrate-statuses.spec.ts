// The data half of `0054_team-statuses` (#714): a database with teams and issues from before it keeps every issue's
// `status`, gets each team its six statuses and every issue the one of its category.
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { createPool, databaseUrl, withAdminConnection } from '../test/postgres.js';
import { migrateSchema, migrationsFolder } from './migrate.js';

const config = inject('testDatabase');
const TAG = '0054_team-statuses';

describe.runIf(config)('the migration to team statuses', { timeout: 60_000 }, () => {
  const adminUrl = config?.adminUrl ?? '';
  const name = `thrustq_test_${randomBytes(6).toString('hex')}`;
  let folder: string | undefined;

  afterAll(async () => {
    await withAdminConnection(adminUrl, (client) => client.query(`drop database if exists "${name}" with (force)`));
    if (folder) await rm(folder, { recursive: true, force: true });
  });

  it('gives every team its statuses and every issue one of its category, changing no status', async () => {
    await withAdminConnection(adminUrl, (client) => client.query(`create database "${name}"`));
    const url = databaseUrl(adminUrl, name);
    const journal = JSON.parse(await readFile(join(migrationsFolder, 'meta/_journal.json'), 'utf8')) as {
      entries: { tag: string }[];
    };
    const at = journal.entries.findIndex((entry) => entry.tag === TAG);
    folder = await mkdtemp(join(tmpdir(), 'thrustq-statuses-'));
    await cp(migrationsFolder, folder, { recursive: true });
    await writeFile(
      join(folder, 'meta/_journal.json'),
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }),
    );
    const { pool, close } = createPool(url, 1);
    try {
      await migrateSchema(pool, folder);
      await pool.query('begin');
      await pool.query(`
        insert into workspace (id, name, slug) values ('01939000-0000-7000-8000-000000000001', 'Acme', 'acme');
        insert into "user" (id, email) values ('01939000-0000-7000-8000-0000000000a0', 'nora@example.com');
        insert into team (id, workspace_id, name, default_project_id) values
          ('01939000-0000-7000-8000-0000000000b1', '01939000-0000-7000-8000-000000000001', 'Web',
           '01939000-0000-7000-8000-0000000000c1');
        insert into project (id, workspace_id, team_id, name, prefix, access) values
          ('01939000-0000-7000-8000-0000000000c1', '01939000-0000-7000-8000-000000000001',
           '01939000-0000-7000-8000-0000000000b1', 'Triage', 'WEB', 'public');
        insert into issue (project_id, number, title, status, creator_id)
        select '01939000-0000-7000-8000-0000000000c1', n, 'Issue ' || n, status,
               '01939000-0000-7000-8000-0000000000a0'
        from unnest(array['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'])
             with ordinality as s(status, n)`);
      await pool.query('commit');

      await migrateSchema(pool);

      const { rows } = await pool.query(`
        select i.status, s.category, s.name, i.updated_at = i.created_at as untouched
        from issue i left join team_status s on s.id = i.status_id order by i.number`);
      expect(rows).toEqual(
        [
          ['backlog', 'Backlog'],
          ['todo', 'Todo'],
          ['in_progress', 'In Progress'],
          ['in_review', 'In Review'],
          ['done', 'Done'],
          ['canceled', 'Canceled'],
        ].map(([status, label]) => ({ status, category: status, name: label, untouched: true })),
      );
      const { rows: statuses } = await pool.query('select count(*)::int as count from team_status');
      // With the triage and duplicate statuses a later migration adds.
      expect(statuses).toEqual([{ count: 8 }]);
    } finally {
      await close();
    }
  });
});
