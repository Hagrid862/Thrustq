import { randomBytes } from 'node:crypto';
import { fold } from '@thrustq/shared';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { setupTestDatabase } from '../test/database.js';
import { databaseUrl, withAdminConnection } from '../test/postgres.js';
import { applyMigrations } from './migrate.js';

const config = inject('testDatabase');

describe.runIf(config)('thrustq_fold', () => {
  const database = setupTestDatabase();
  const folded = async (values: readonly string[]) => {
    const { rows } = await database.db.execute<{ folded: string }>(
      sql`select thrustq_fold(value) as folded from unnest(${sql.param(values)}::text[]) with ordinality as t(value, at) order by at`,
    );
    return rows.map((row) => row.folded);
  };

  // The migration holds the table of accented Latin letters as two strings. When `fold` changes, this fails: a new
  // migration must replace the function and write the stored texts again.
  it('folds every letter of the Latin blocks as `fold` does', async () => {
    const letters = Array.from({ length: 0x250 - 0x20 }, (_, index) => String.fromCodePoint(0x20 + index));
    const found = await folded(letters);
    const differing = letters.flatMap((letter, index) => {
      const expected = fold(letter);
      // Only a letter that folds to one plain ASCII letter is translated: `ß` and `æ` stay as they are, as in `fold`.
      const lower = letter.toLowerCase();
      return /^[a-z]$/.test(expected) && found[index] !== expected ? [{ letter, lower, got: found[index] }] : [];
    });
    expect(differing).toEqual([]);
  });

  it('folds a text, and leaves other scripts to case', async () => {
    expect(await folded(['Zażółć GĘŚLĄ jaźń', 'Straße ÆTHER', 'ΑΘΗΝΑ Журнал', 'plain 100% _\\', ''])).toEqual([
      'zazolc gesla jazn',
      'straße æther',
      'αθηνα журнал',
      'plain 100% _\\',
      '',
    ]);
  });
});

// The search's indexes need `pg_trgm`, which a database may already have in a schema that is not on the search path
// (#636).
describe.runIf(config)('the migrations beside pg_trgm in a schema of its own', { timeout: 60_000 }, () => {
  const adminUrl = config?.adminUrl ?? '';
  const name = `thrustq_test_${randomBytes(6).toString('hex')}`;

  afterAll(async () => {
    await withAdminConnection(adminUrl, (admin) => admin.query(`drop database if exists "${name}" with (force)`));
  });

  it('apply, and writes and lookups work with any search path, also after pg_trgm moves', async () => {
    await withAdminConnection(adminUrl, (admin) => admin.query(`create database "${name}"`));
    const url = databaseUrl(adminUrl, name);
    await withAdminConnection(url, (client) =>
      client.query(`create schema extensions; create extension pg_trgm schema extensions`),
    );

    await applyMigrations(url);

    await withAdminConnection(url, async (client) => {
      const { rows } = await client.query(`select indexname from pg_indexes
        where tablename in ('issue_search', 'comment_search') and indexdef like '%thrustq_trigram_keys%'
        order by indexname`);
      expect(rows.map((row) => row.indexname)).toEqual([
        'comment_search_body_idx',
        'issue_search_description_idx',
        'issue_search_title_idx',
      ]);
      const found = `select public.thrustq_trigram_keys(w, 'zolty blad')
          @> public.thrustq_word_keys(w, 'olty') as has from (select gen_random_uuid() as w) as workspace`;
      await client.query(`set search_path = ''`);
      expect((await client.query(found)).rows).toEqual([{ has: true }]);
      await client.query('create schema moved; alter extension pg_trgm set schema moved; reset search_path');
      expect((await client.query(found)).rows).toEqual([{ has: true }]);
      // A write of a title runs the index's function.
      await client.query(`insert into public."user" (id, email, name)
          values ('00000000-0000-7000-8000-000000000001', 'moved@example.test', 'Moved');
        insert into public.workspace (id, name, slug) values ('00000000-0000-7000-8000-000000000002', 'Moved', 'moved');
        begin;
        set constraints all deferred;
        insert into public.team (id, workspace_id, name, default_project_id) values
          ('00000000-0000-7000-8000-000000000003', '00000000-0000-7000-8000-000000000002', 'Team',
           '00000000-0000-7000-8000-000000000004');
        insert into public.project (id, workspace_id, team_id, name, prefix, access) values
          ('00000000-0000-7000-8000-000000000004', '00000000-0000-7000-8000-000000000002',
           '00000000-0000-7000-8000-000000000003', 'Project', 'MOVE', 'public');
        commit;
        insert into public.issue (id, project_id, number, title, creator_id) values
          ('00000000-0000-7000-8000-000000000005', '00000000-0000-7000-8000-000000000004', 1, 'Written after the move',
           '00000000-0000-7000-8000-000000000001')`);
      expect((await client.query('select title from public.issue_search')).rows).toEqual([
        { title: 'written after the move' },
      ]);
    });
  });
});

describe.runIf(config)('the keys of the search indexes', () => {
  const database = setupTestDatabase();

  // The indexes narrow by the keys of a word before `like` looks: a text with the word must have every one of them.
  it('are all in every text that has the word', async () => {
    const texts = [
      'Zażółć gęślą jaźń: użytkownik_1, BA-1 (42) !!! 100% a\\b',
      'Straße ÆTHER İstanbul',
      'ΑΘΗΝΑ σοφός, Привет мир',
      '中文检索测试 fix🚀🚀now\tnext\nline  aaaaaa',
      'a-a 0-a -0 ab- -ab a0 0a aa-0a ci/cd v1.2 c++ x½y ½½',
    ];
    const { rows } = await database.db.execute<{ word: string }>(sql`
      select substr(text, "from", length) as "word"
      from (select thrustq_fold(value) as text, gen_random_uuid() as workspace
          from unnest(${sql.param(texts)}::text[]) as value) as texts
        cross join lateral generate_series(1, length(text)) as "from"
        cross join lateral generate_series(1, length(text) - "from" + 1) as length
      where not thrustq_trigram_keys(workspace, text) @> thrustq_word_keys(workspace, substr(text, "from", length))`);
    expect(rows).toEqual([]);
  });

  it('are the trigrams every text with the word has, and differ between workspaces', async () => {
    const { rows } = await database.db.execute(sql`
      select cardinality(thrustq_word_keys(a, 'zadanie')) as latin, cardinality(thrustq_word_keys(a, 'привет')) as other,
        cardinality(thrustq_word_keys(a, 'ab')) as short,
        cardinality(thrustq_word_keys(a, '½½½')) as signs,
        -- The end of "ba" and the start of "1", which the punctuation between them fixes.
        cardinality(thrustq_word_keys(a, 'ba-1')) as punctuated,
        thrustq_word_keys(a, 'zadanie') && thrustq_word_keys(b, 'zadanie') as shared
      from (select gen_random_uuid() as a, gen_random_uuid() as b) as workspaces`);
    expect(rows).toEqual([{ latin: 5, other: 4, short: 0, signs: 0, punctuated: 2, shared: false }]);
  });
});

// The rows that were there before the triggers, filled in by `applyMigrations` while the API writes.
describe.runIf(config)('the backfill of the search texts', { timeout: 60_000 }, () => {
  const adminUrl = config?.adminUrl ?? '';
  const name = `thrustq_test_${randomBytes(6).toString('hex')}`;
  const url = config ? databaseUrl(adminUrl, name) : '';
  const [user, workspace, team, project] = [1, 2, 3, 4].map((n) => `00000000-0000-7000-8000-00000000000${n}`);
  let client: pg.Client;

  // What a trigger writes, or the backfill: both must be this.
  const wrong = `
    select i.id from issue i join project p on p.id = i.project_id left join issue_search s on s.issue_id = i.id
    where s.title is distinct from thrustq_fold(i.title)
       or s.description is distinct from thrustq_fold(left(i.description, 50000))
       or s.workspace_id is distinct from p.workspace_id
    union all
    select c.id from comment c join issue i on i.id = c.issue_id join project p on p.id = i.project_id
      left join comment_search s on s.comment_id = c.id
    where s.body is distinct from thrustq_fold(c.body) or s.issue_id is distinct from c.issue_id
       or s.workspace_id is distinct from p.workspace_id`;
  const wrongRows = async () => (await client.query(wrong)).rowCount;

  beforeAll(async () => {
    await withAdminConnection(adminUrl, (admin) => admin.query(`create database "${name}"`));
    await applyMigrations(url);
    client = new pg.Client({ connectionString: url });
    await client.connect();
    // More issues and comments than one batch holds, one description past the searched part.
    await client.query(`
      insert into "user" (id, email, name) values ('${user}', 'backfill@example.test', 'Backfill');
      insert into workspace (id, name, slug) values ('${workspace}', 'Backfill', 'backfill');
      begin;
      set constraints all deferred;
      insert into team (id, workspace_id, name, default_project_id)
        values ('${team}', '${workspace}', 'Team', '${project}');
      insert into project (id, workspace_id, team_id, name, prefix, access)
        values ('${project}', '${workspace}', '${team}', 'Project', 'FILL', 'public');
      commit;
      insert into issue (id, project_id, number, title, description, creator_id)
        select uuidv7(), '${project}', n, 'Żółć ' || n, case n when 1 then repeat('Ą', 60000) else 'Łąka ' || n end, '${user}'
        from generate_series(1, 450) n;
      insert into comment (id, issue_id, author_id, body)
        select uuidv7(), id, '${user}', 'Źródło ' || number from issue;`);
  });

  afterAll(async () => {
    await client?.end();
    await withAdminConnection(adminUrl, (admin) => admin.query(`drop database if exists "${name}" with (force)`));
  });

  it('is what the triggers write', async () => {
    expect(await wrongRows()).toBe(0);
    const { rows } = await client.query(
      'select length(description) as length from issue_search order by 1 desc limit 1',
    );
    expect(rows).toEqual([{ length: 50_000 }]);
  });

  it('writes every missing row, and a second run changes nothing', async () => {
    await client.query('delete from issue_search; delete from comment_search');
    await applyMigrations(url);
    expect(await wrongRows()).toBe(0);
    const versions = 'select xmin::text from issue_search union all select xmin::text from comment_search order by 1';
    const before = (await client.query(versions)).rows;
    await applyMigrations(url);
    expect((await client.query(versions)).rows).toEqual(before);
  });

  it('waits for a row an open write holds, without blocking the write, and keeps what the write stored', async () => {
    await client.query('delete from issue_search; delete from comment_search');
    const writer = new pg.Client({ connectionString: url });
    await writer.connect();
    try {
      await writer.query('begin');
      // One issue with a status change, which writes no text, and one with a new title, which its trigger stores.
      await writer.query(`update issue set status = 'done' where number = 7`);
      await writer.query(`update issue set title = 'Nowy tytuł' where number = 300`);
      await writer.query(`update comment set body = 'Nowa treść' where body = 'Źródło 8'`);
      let settled = false;
      const run = applyMigrations(url).finally(() => {
        settled = true;
      });
      // Every other row is filled in while the write is open: 448 issues and 449 comments.
      const filled = 'select 1 from issue_search union all select 1 from comment_search';
      await expect.poll(async () => (await client.query(filled)).rowCount, { timeout: 30_000 }).toBe(897);
      expect(settled).toBe(false);
      // The backfill holds nothing the writer could wait for and waits for nothing it holds.
      await writer.query(`update issue set title = title || ' 2' where number = 9`);
      await writer.query('commit');
      await run;
      expect(await wrongRows()).toBe(0);
    } finally {
      await writer.end();
    }
  });
});
