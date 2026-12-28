import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPool, databaseUrl, withAdminConnection } from '../test/postgres.js';
import { MIGRATION_LOCKS, migrateSchema, migrationsFolder } from './migrate.js';

const config = inject('testDatabase');

interface Journal {
  entries: { idx: number; tag: string; when: number }[];
}

const readJournal = async (folder: string) =>
  JSON.parse(await readFile(join(folder, 'meta/_journal.json'), 'utf8')) as Journal;

describe.runIf(config)('the migration runner', { timeout: 60_000 }, () => {
  const adminUrl = config?.adminUrl ?? '';
  const prefix = `thrustq_test_${randomBytes(6).toString('hex')}`;
  const databases: string[] = [];
  const folders: string[] = [];
  let count = 0;

  const emptyDatabase = async () => {
    const name = `${prefix}_${count++}`;
    databases.push(name);
    await withAdminConnection(adminUrl, (client) => client.query(`create database "${name}"`));
    return databaseUrl(adminUrl, name);
  };

  /** A copy of the migrations with `entries` as its journal and `files` added. */
  const folderWith = async (entries: Journal['entries'], files: Record<string, string> = {}) => {
    const folder = await mkdtemp(join(tmpdir(), 'thrustq-migrations-'));
    folders.push(folder);
    await cp(migrationsFolder, folder, { recursive: true });
    await writeFile(join(folder, 'meta/_journal.json'), JSON.stringify({ entries }));
    for (const [file, content] of Object.entries(files)) await writeFile(join(folder, file), content);
    return folder;
  };

  /** A journal of `tags` only, each with one file of `sql`. */
  const folderOf = (migrations: Record<string, string>) =>
    folderWith(
      Object.keys(migrations).map((tag, idx) => ({ idx, tag, when: idx + 1, breakpoints: true })),
      Object.fromEntries(Object.entries(migrations).map(([tag, sql]) => [`${tag}.sql`, sql])),
    );

  let shipped: Journal['entries'];
  beforeAll(async () => {
    shipped = (await readJournal(migrationsFolder)).entries;
  });

  afterAll(async () => {
    await withAdminConnection(adminUrl, async (client) => {
      for (const name of databases) await client.query(`drop database if exists "${name}" with (force)`);
    });
    for (const folder of folders) await rm(folder, { recursive: true, force: true });
  });

  const applied = async (pool: ReturnType<typeof createPool>['pool']) => {
    const { rows } = await pool.query<{ created_at: string }>(
      'select created_at from drizzle.__drizzle_migrations order by id',
    );
    return rows.map((row) => Number(row.created_at));
  };

  it('keeps the migrations before a failed one, and goes on from there', async () => {
    const url = await emptyDatabase();
    const { pool, close } = createPool(url, 2);
    try {
      const failing = await folderOf({
        '0000_first': 'create table first (id int);',
        '0001_second': 'create table second (id int);--> statement-breakpoint\nselect 1 / 0;',
      });
      await expect(migrateSchema(pool, failing)).rejects.toThrow('Migration 0001_second was not applied');
      expect(await applied(pool)).toEqual([1]);
      // Nothing of the failed one is left.
      expect((await pool.query("select to_regclass('second') as found")).rows).toEqual([{ found: null }]);

      const fixed = await folderOf({
        '0000_first': 'create table first (id int);',
        '0001_second': 'create table second (id int);',
      });
      await migrateSchema(pool, fixed);
      expect(await applied(pool)).toEqual([1, 2]);
    } finally {
      await close();
    }
  });

  it('runs a migration again until it gets its lock', async () => {
    const url = await emptyDatabase();
    const { pool, close } = createPool(url, 3);
    try {
      const folder = await folderOf({ '0000_first': 'create table first (id int);' });
      await migrateSchema(pool, folder);
      await writeFile(join(folder, '0001_second.sql'), 'alter table first add column name text;');
      await writeFile(
        join(folder, 'meta/_journal.json'),
        JSON.stringify({
          entries: ['0000_first', '0001_second'].map((tag, idx) => ({ idx, tag, when: idx + 1, breakpoints: true })),
        }),
      );

      const holder = await pool.connect();
      await holder.query('begin; insert into first values (1)');
      const migration = migrateSchema(pool, folder);
      // Longer than one wait for a lock.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      expect(await applied(pool)).toEqual([1]);
      await holder.query('commit');
      holder.release();
      await migration;
      expect(await applied(pool)).toEqual([1, 2]);
    } finally {
      await close();
    }
  });

  // A migration that locks two tables one after the other can deadlock with a write that takes them the other way round.
  it('locks up front every table of a migration that locks more than one', async () => {
    /** They take their locks in their own SQL. */
    const ownLocks = ['0030_index-list-page-order', '0031_search-folded-text'];
    const modes: Record<string, string> = {
      ShareLock: 'share',
      ShareRowExclusiveLock: 'share row exclusive',
      ExclusiveLock: 'exclusive',
      AccessExclusiveLock: 'access exclusive',
    };
    const strength = Object.values(modes);
    const url = await emptyDatabase();
    const { pool, close } = createPool(url, 1);
    try {
      // What production had when #631 was made: before it, nothing is applied beside a running API any more.
      await migrateSchema(pool, await folderWith(shipped.slice(0, 26)));
      const locked = new Map<string, [string, string][]>();
      for (let index = 26; index < shipped.length; index++) {
        const tag = shipped[index]?.tag ?? '';
        const statements = (await readFile(join(migrationsFolder, `${tag}.sql`), 'utf8')).split(
          '--> statement-breakpoint',
        );
        // Named before the migration runs: what it drops is gone from `pg_class` by the time the locks are read.
        const before = await pool.query<{ oid: number; relname: string }>(
          "select oid, relname from pg_class where relkind in ('r', 'p', 'v') and relnamespace = 'public'::regnamespace",
        );
        const names = new Map(before.rows.map((row) => [row.oid, row.relname]));
        await pool.query('begin');
        for (const statement of statements) await pool.query(statement);
        const { rows } = await pool.query<{ relation: number; mode: string }>(
          `select relation, mode from pg_locks
            where pid = pg_backend_pid() and mode = any($1) and relation = any($2::oid[])`,
          [Object.keys(modes), [...names.keys()]],
        );
        await pool.query('commit');
        const strongest = new Map<string, string>();
        for (const { relation, mode } of rows) {
          const relname = names.get(relation) ?? '';
          const next = modes[mode] ?? mode;
          if (strength.indexOf(next) >= strength.indexOf(strongest.get(relname) ?? '')) strongest.set(relname, next);
        }
        if (strongest.size > 1) locked.set(tag, [...strongest].sort());
      }

      const declared = Object.entries(MIGRATION_LOCKS).map(([tag, locks]) => [
        tag,
        locks.map(([table, mode]) => [table.replace(/^public\./, '').replaceAll('"', ''), mode]).sort(),
      ]);
      expect([...locked].filter(([tag]) => !ownLocks.includes(tag))).toEqual(declared);
    } finally {
      await close();
    }
  });
});
