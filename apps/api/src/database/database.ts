import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';

/** The connection pool. Drizzle goes on top of it with the first table (ADR 0003). */
@Injectable()
export class Database implements OnModuleDestroy {
  private readonly pool: pg.Pool | null;

  constructor() {
    const url = process.env.DATABASE_URL;
    if (!url && process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is not set');
    this.pool = url ? new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 }) : null;
    // An idle connection that drops must not crash the process.
    this.pool?.on('error', () => {});
  }

  async check(): Promise<'ok' | 'not-configured'> {
    if (!this.pool) return 'not-configured';
    await this.pool.query('select 1');
    return 'ok';
  }

  async onModuleDestroy() {
    await this.pool?.end();
  }
}
