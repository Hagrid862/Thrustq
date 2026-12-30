import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { CONFIG, type Config } from '../config/config.js';
import { BACKFILL_TABLE, migrationsFolder, SEARCH_BACKFILL } from './migrate.js';
import * as schema from './schema.js';

/** The Drizzle client with the whole schema. */
export type Db = NodePgDatabase<typeof schema>;

/** The client inside a transaction. Functions that write take this, so they can't run outside one. */
export type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Either: for functions that only read, so they run inside the caller's transaction when there is one. */
export type Client = Db | Transaction;

/**
 * `operand = any($1::uuid[])`: `ids` as **one** array parameter, never empty-checked. Drizzle's `inArray` binds one
 * parameter per id, so a statement grows with the list and fails at PostgreSQL's 65,535 parameters; read paths whose
 * lists come from the data or the request (the sync pull) use this instead. An empty list matches nothing.
 */
export function isAnyUuid(operand: SQLWrapper, ids: Iterable<string>): SQL {
  return sql`${operand} = any(${sql.param([...new Set(ids)])}::uuid[])`;
}

/** Wraps a pool in Drizzle. Used by the `Database` provider and by the test harness. */
export function createDb(pool: pg.Pool): Db {
  const wrap = (client: pg.Pool | pg.PoolClient): Db => drizzle({ client, schema, casing: 'snake_case' });
  const db = wrap(pool);
  const bound = new WeakMap<pg.PoolClient, Db>();
  // Drizzle's own transaction on a pool sends `begin` before its `try`, so it keeps the connection when `begin` fails.
  // Here the connection is taken and returned around the whole transaction: the pool drops one that can't be used.
  db.transaction = async (work, config) => {
    const client = await pool.connect();
    try {
      let own = bound.get(client);
      if (!own) {
        own = wrap(client);
        bound.set(client, own);
      }
      return await own.transaction(work, config);
    } finally {
      client.release();
    }
  };
  return db;
}

/**
 * Keeps a lost connection from ending the process. A pool hears the errors of the connections it holds idle only; one
 * that is checked out, such as a transaction between two statements, needs a listener of its own. The statement that
 * meets the lost connection fails, and the pool drops the connection when it is returned.
 */
export function tolerateLostConnections(pool: pg.Pool): void {
  pool.on('error', () => {});
  pool.on('connect', (client) => client.on('error', () => {}));
}

/**
 * Runs `work` in one transaction: it commits when `work` resolves and rolls back when it throws.
 * Every write goes through here. Its change log rows (`changes` in `sync/change-writer.ts`, ADR 0002) and pg-boss jobs
 * (ADR 0003) are written in the same transaction, so a change and its side effects commit together or not at all.
 */
export function transaction<T>(db: Db, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(work);
}

/**
 * Ends `pool` and resolves once every one of its connections has closed. `pool.end()` alone resolves before that, so
 * a `drop database … with (force)` right after it (the test harness) would terminate connections still closing.
 */
export function trackConnections(pool: pg.Pool): { end(): Promise<void> } {
  const closed: Promise<unknown>[] = [];
  pool.on('connect', (client) => closed.push(new Promise((resolve) => client.once('end', resolve))));
  return {
    async end() {
      if (!pool.ending) await pool.end();
      await Promise.all(closed);
    },
  };
}

/** PostgreSQL's `undefined_table`: nothing has ever been migrated. */
const UNDEFINED_TABLE = '42P01';

/** How long the health check's migration query may run, a lock wait included. */
const MIGRATION_QUERY_TIMEOUT_MS = 2000;

/**
 * The `created_at` of every applied migration and whether the search's texts have been filled in, in a transaction of
 * its own so the timeout ends with it.
 */
async function migrationRecords(pool: pg.Pool): Promise<{ applied: Set<number>; backfilled: boolean }> {
  const connection = await pool.connect();
  try {
    await connection.query('begin read only');
    await connection.query(`set local statement_timeout = ${MIGRATION_QUERY_TIMEOUT_MS}`);
    const { rows } = await connection.query<{ created_at: string }>(
      'select created_at from drizzle.__drizzle_migrations',
    );
    const filled = await connection.query(`select 1 from ${BACKFILL_TABLE} where name = $1`, [SEARCH_BACKFILL]);
    await connection.query('commit');
    connection.release();
    return { applied: new Set(rows.map((row) => Number(row.created_at))), backfilled: filled.rows.length > 0 };
  } catch (error) {
    // Closing the connection ends the failed transaction.
    connection.release(true);
    throw error;
  }
}

/** The connection pool and the Drizzle client on top of it. */
@Injectable()
export class Database implements OnApplicationShutdown {
  private readonly connections: pg.Pool | null;
  private readonly tracked: { end(): Promise<void> } | null;
  private readonly client: Db | null;
  private readonly logger = new Logger(Database.name);
  /** When each migration shipped with this build was generated, which is how Drizzle records an applied one. */
  private shipped: number[] | undefined;

  constructor(@Inject(CONFIG) config: Config) {
    // Configuration makes DATABASE_URL required in production.
    const url = config.DATABASE_URL;
    this.connections = url ? new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 }) : null;
    if (this.connections) tolerateLostConnections(this.connections);
    this.tracked = this.connections ? trackConnections(this.connections) : null;
    this.client = this.connections ? createDb(this.connections) : null;
  }

  /** The Drizzle client, for reads. Throws when no database is configured (development without DATABASE_URL). */
  get db(): Db {
    if (!this.client) throw new Error('No database configured: set DATABASE_URL');
    return this.client;
  }

  /** See `transaction()`. */
  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return transaction(this.db, work);
  }

  /**
   * Runs `work` in one **repeatable-read, read-only** transaction: every query sees the same snapshot, taken at its
   * first query, and nothing can be written. For reads that must agree with each other, such as a sync pull
   * (visibility, rows and the cursor from one moment). Writers stay at READ COMMITTED (`transaction`).
   */
  snapshot<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  async check(): Promise<'ok' | 'not-configured'> {
    if (!this.connections) return 'not-configured';
    await this.connections.query('select 1');
    return 'ok';
  }

  /**
   * Whether every migration in `migrations` is recorded as applied, and the backfill after them as finished. Extra
   * records (an older build after a rollback) don't count against it. Never throws: the health check must not fail
   * because of this.
   */
  async migrationState(): Promise<'current' | 'pending' | 'unknown'> {
    if (!this.connections) return 'unknown';
    try {
      this.shipped ??= readMigrationFiles({ migrationsFolder }).map((migration) => migration.folderMillis);
      const { applied, backfilled } = await migrationRecords(this.connections);
      return backfilled && this.shipped.every((when) => applied.has(when)) ? 'current' : 'pending';
    } catch (error) {
      if ((error as { code?: unknown }).code === UNDEFINED_TABLE) return 'pending';
      // Only in the log: the route is public, so the answer says no more than `unknown`.
      this.logger.warn(`migration state unknown: ${error instanceof Error ? error.message : String(error)}`);
      return 'unknown';
    }
  }

  /**
   * Closed last, after every `onModuleDestroy` (the job runner stops there and may still finish a job, writing through
   * this pool) and after the HTTP server stopped taking requests. Resolves once every connection has closed.
   */
  async onApplicationShutdown() {
    await this.tracked?.end();
  }
}
