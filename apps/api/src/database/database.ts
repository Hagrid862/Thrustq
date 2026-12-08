import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { CONFIG, type Config } from '../config/config.js';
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
  return drizzle({ client: pool, schema, casing: 'snake_case' });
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

/** The connection pool and the Drizzle client on top of it. */
@Injectable()
export class Database implements OnApplicationShutdown {
  private readonly connections: pg.Pool | null;
  private readonly tracked: { end(): Promise<void> } | null;
  private readonly client: Db | null;

  constructor(@Inject(CONFIG) config: Config) {
    // Configuration makes DATABASE_URL required in production.
    const url = config.DATABASE_URL;
    this.connections = url ? new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 }) : null;
    // An idle connection that drops must not crash the process.
    this.connections?.on('error', () => {});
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
   * Closed last, after every `onModuleDestroy` (the job runner stops there and may still finish a job, writing through
   * this pool) and after the HTTP server stopped taking requests. Resolves once every connection has closed.
   */
  async onApplicationShutdown() {
    await this.tracked?.end();
  }
}
