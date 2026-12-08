import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { CONFIG, type Config } from '../config/config.js';

/** The connection pool. Drizzle goes on top of it with the first table (ADR 0003). */
@Injectable()
export class Database implements OnModuleDestroy {
  private readonly pool: pg.Pool | null;

  constructor(@Inject(CONFIG) config: Config) {
    // Configuration makes DATABASE_URL required in production.
    const url = config.DATABASE_URL;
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
