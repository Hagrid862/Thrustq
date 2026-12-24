import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asc, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db, type Transaction } from '../database/database.js';
import { change, workspaceCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createLabel, createProject, createUser, createWorkspace } from '../test/factories.js';
import { changes } from './change-writer.js';

// The rule (data-model.md, "Sync"; README, "Database"): only the change writer writes the change log and the
// counters, so every change gets its `seq` under the counter lock and a scope from `change-scope.ts`.
const WRITER = 'sync/change-writer.ts';
// The one other place: a deleted workspace takes its log and counter with it (#700). It only deletes them.
const PURGE = 'workspace/workspace-purge.ts';
const DRIZZLE_WRITE = /\.(insert|update|delete)\(\s*(change|workspaceCounter)\s*\)/;
const SQL_WRITE = /\b(insert\s+into|update|delete\s+from|truncate)\s+("?public"?\.)?"?(change|workspace_counter)\b/i;

const src = fileURLToPath(new URL('..', import.meta.url));

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return files(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('the change log', () => {
  it('is written only by the change writer', () => {
    const offenders = files(src)
      .map((path) => relative(src, path).split('\\').join('/'))
      .filter((path) => path !== WRITER && path !== PURGE)
      .flatMap((path) =>
        readFileSync(join(src, path), 'utf8')
          .split('\n')
          .flatMap((line, index) =>
            DRIZZLE_WRITE.test(line) || SQL_WRITE.test(line) ? [`${path}:${index + 1}: ${line.trim()}`] : [],
          ),
      );
    expect(offenders, 'Write changes with `changes` from sync/change-writer.ts').toEqual([]);
  });

  it('is only ever deleted by the purge of a workspace', () => {
    expect(readFileSync(join(src, PURGE), 'utf8')).not.toMatch(
      /\b(insert\s+into|update)\s+(change|workspace_counter)\b/i,
    );
  });

  it('is still written by the change writer', () => {
    const writer = readFileSync(join(src, WRITER), 'utf8');
    expect(writer).toMatch(/\.insert\(change\)/);
    expect(writer).toMatch(/\.update\(workspaceCounter\)/);
  });
});

/** A promise and the function that resolves it. */
function signal() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe.runIf(hasTestDatabase)('change writer: seq', () => {
  const database = setupTestDatabase();
  // Its own pool, so concurrent transactions get their own connections and a reader is never queued behind them.
  let db: Db;

  beforeAll(() => {
    db = createDb(database.openPool(12));
  });

  /** What a pull sees: the counter and the changes of the workspace, from one repeatable-read snapshot. */
  const read = (workspaceId: string) =>
    db.transaction(
      async (tx) => {
        const [counter] = await tx
          .select({ lastSeq: workspaceCounter.lastSeq })
          .from(workspaceCounter)
          .where(eq(workspaceCounter.workspaceId, workspaceId));
        const rows = await tx
          .select({ seq: change.seq, entityId: change.entityId })
          .from(change)
          .where(eq(change.workspaceId, workspaceId))
          .orderBy(asc(change.seq));
        return { lastSeq: counter?.lastSeq, rows };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );

  const labels = async (workspaceId: string, count: number) =>
    Promise.all(Array.from({ length: count }, async () => (await createLabel(database.db, { workspaceId })).id));

  /** Waits until another connection of this database waits for a lock. */
  async function untilSomeoneWaits() {
    for (let attempt = 0; attempt < 200; attempt++) {
      const { rows } = await database.db.execute<{ waiting: number }>(sql`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`);
      if ((rows[0]?.waiting ?? 0) > 0) return;
      await pause(10);
    }
    throw new Error('No transaction is waiting for a lock');
  }

  it('starts the counter at 0 with the workspace', async () => {
    const { id } = await createWorkspace(database.db);
    expect(await read(id)).toEqual({ lastSeq: 0, rows: [] });
  });

  it('gives the changes of one transaction consecutive seq, and moves the counter', async () => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const [a, b, c] = await labels(workspaceId, 3);
    await db.transaction(async (tx) => {
      await changes.upsert(tx, 'label', [a as string, b as string]);
      await changes.upsert(tx, 'label', c as string);
    });
    await db.transaction((tx) => changes.upsert(tx, 'label', a as string));
    expect(await read(workspaceId)).toEqual({
      lastSeq: 4,
      rows: [
        { seq: 1, entityId: a },
        { seq: 2, entityId: b },
        { seq: 3, entityId: c },
        { seq: 4, entityId: a },
      ],
    });
  });

  it('counts each workspace on its own', async () => {
    const [one, two] = [await createWorkspace(database.db), await createWorkspace(database.db)];
    const [a] = await labels(one.id, 1);
    const [b] = await labels(two.id, 1);
    await db.transaction(async (tx) => {
      await changes.upsert(tx, 'label', a as string);
      await changes.upsert(tx, 'label', b as string);
    });
    expect((await read(one.id)).rows).toEqual([{ seq: 1, entityId: a }]);
    expect((await read(two.id)).rows).toEqual([{ seq: 1, entityId: b }]);
  });

  it('locks the counters of several workspaces in id order, so two such writers cannot deadlock', async () => {
    const lower = '01939000-0000-7000-8000-00000000000a';
    const higher = '01939000-0000-7000-8000-00000000000b';
    // The higher one first, so it lies first in the table and a scan of the counters meets it first.
    for (const id of [higher, lower]) await createWorkspace(database.db, { id });
    const both = [...(await labels(lower, 1)), ...(await labels(higher, 1))];
    const locked = signal();
    const release = signal();
    const lock = (tx: Transaction, workspaceId: string, config?: { noWait: true }) =>
      tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId)).for('update', config);

    const holder = db.transaction(async (tx) => {
      await lock(tx, lower);
      locked.resolve();
      await release.promise;
    });
    await locked.promise;
    const writer = db.transaction(async (tx) => {
      // The order must not depend on the plan: without these joins the planner scans the counters, as it may anyway.
      await tx.execute(sql`set local enable_nestloop = off`);
      await tx.execute(sql`set local enable_mergejoin = off`);
      await changes.upsert(tx, 'label', both);
    });
    try {
      await untilSomeoneWaits();
      // It waits for the lower one, so it must not hold the higher one yet.
      await expect(db.transaction((tx) => lock(tx, higher, { noWait: true }))).resolves.toHaveLength(1);
    } finally {
      release.resolve();
    }
    await Promise.all([holder, writer]);
    expect([(await read(lower)).lastSeq, (await read(higher)).lastSeq]).toEqual([1, 1]);
  });

  it('refuses a workspace without a counter', async () => {
    const [counterless] = await db
      .execute<{ id: string }>(sql`insert into workspace (name, slug) values ('No counter', 'no-counter') returning id`)
      .then((result) => result.rows);
    const label = await createLabel(database.db, { workspaceId: counterless?.id });
    await expect(db.transaction((tx) => changes.upsert(tx, 'label', label.id))).rejects.toThrow(
      /has no workspace_counter row/,
    );
  });

  // Removing a member records the delete of one assignment marker per issue they were assigned to, and their scopes
  // are read from those issues. PostgreSQL takes at most 65,535 bind parameters in a statement.
  it('records the deletes of rows under more issues than a statement takes parameters', {
    timeout: 120_000,
  }, async () => {
    const issues = 65_536;
    const { id: workspaceId } = await createWorkspace(database.db);
    const project = await createProject(database.db, { workspaceId });
    const { id: userId } = await createUser(database.db);
    const { rows } = await database.db.execute<{ id: string }>(sql`
      insert into issue (project_id, number, title, creator_id)
      select ${project.id}, n, 'Issue ' || n, ${userId} from generate_series(1, ${issues}::int) as n
      returning id`);
    const markers = rows.map((row) => ({ id: randomUUID(), issueId: row.id, userId }));

    await db.transaction((tx) => changes.delete(tx, 'assignment_marker', markers));

    const written = await database.db.execute(sql`
      select count(*)::int as n, max(seq)::int as last from change
      where workspace_id = ${workspaceId} and entity = 'assignment_marker' and op = 'delete'
        and project_id = ${project.id} and user_id = ${userId}`);
    expect(written.rows[0]).toEqual({ n: issues, last: issues });
  });

  it('makes a second writer wait for the first, and a reader sees neither until each commits', async () => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const [a, b] = (await labels(workspaceId, 2)) as [string, string];
    const recorded = signal();
    const release = signal();

    const first = db.transaction(async (tx) => {
      await changes.upsert(tx, 'label', a);
      recorded.resolve();
      await release.promise;
    });
    await recorded.promise;
    let secondDone = false;
    const second = db
      .transaction((tx) => changes.upsert(tx, 'label', b))
      .then(() => {
        secondDone = true;
      });
    await untilSomeoneWaits();

    expect(secondDone).toBe(false);
    expect(await read(workspaceId)).toEqual({ lastSeq: 0, rows: [] });

    release.resolve();
    await Promise.all([first, second]);
    expect(await read(workspaceId)).toEqual({
      lastSeq: 2,
      rows: [
        { seq: 1, entityId: a },
        { seq: 2, entityId: b },
      ],
    });
  });

  it('leaves no gap when a writer rolls back: the next one takes its seq', async () => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const [a, b, c] = (await labels(workspaceId, 3)) as [string, string, string];
    const recorded = signal();
    const release = signal();

    const failing = db.transaction(async (tx) => {
      await changes.upsert(tx, 'label', [a, b]);
      recorded.resolve();
      await release.promise;
      throw new Error('rolled back');
    });
    await recorded.promise;
    const waiting = db.transaction((tx) => changes.upsert(tx, 'label', c));
    await untilSomeoneWaits();

    release.resolve();
    await expect(failing).rejects.toThrow('rolled back');
    await waiting;
    expect(await read(workspaceId)).toEqual({ lastSeq: 1, rows: [{ seq: 1, entityId: c }] });
  });

  it('under concurrent writers that commit and roll back, a reader always sees exactly 1..last_seq', async () => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const writers = 40;
    const ids = await labels(workspaceId, writers * 3);
    let running = true;
    const committed: string[][] = [];

    const writer = async (index: number) => {
      await pause(Math.random() * 20);
      const mine = ids.slice(index * 3, index * 3 + 1 + (index % 3));
      const rollBack = index % 4 === 1;
      try {
        await db.transaction(async (tx) => {
          await changes.upsert(tx, 'label', mine);
          // Hold the lock a little, so others queue behind it and the reader runs meanwhile.
          await pause(Math.random() * 5);
          if (rollBack) throw new Error('rolled back');
        });
        committed.push(mine);
      } catch (error) {
        if (!rollBack) throw error;
      }
    };

    const snapshots: number[] = [];
    const reader = async () => {
      while (running) {
        const { lastSeq, rows } = await read(workspaceId);
        expect(rows.map((row) => row.seq)).toEqual(Array.from({ length: lastSeq ?? 0 }, (_, i) => i + 1));
        snapshots.push(lastSeq ?? 0);
        await pause(1);
      }
    };

    const readers = [reader(), reader()];
    await Promise.all(Array.from({ length: writers }, (_, index) => writer(index)));
    running = false;
    await Promise.all(readers);

    const { lastSeq, rows } = await read(workspaceId);
    const total = committed.reduce((sum, mine) => sum + mine.length, 0);
    expect(lastSeq).toBe(total);
    expect(rows.map((row) => row.seq)).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    // Each committed transaction's changes are consecutive and in its own order.
    const seqOf = new Map(rows.map((row) => [row.entityId, row.seq]));
    for (const mine of committed) {
      const seqs = mine.map((id) => seqOf.get(id) ?? -1);
      expect(seqs).toEqual(seqs.map((_, i) => (seqs[0] ?? 0) + i));
    }
    // Rolled-back labels never appear.
    expect(rows.length).toBe(total);
    expect(snapshots.length).toBeGreaterThan(0);
  });
});
