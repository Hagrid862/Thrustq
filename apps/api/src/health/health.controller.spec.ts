import 'reflect-metadata';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';

// The status over HTTP: Railway's health check needs 200 whatever the migration state is. The tests run in order,
// each leaving the migration records worse than it found them.
describe.runIf(hasTestDatabase)('GET /api/health and the migrations', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  const warn = vi.spyOn(Logger.prototype, 'warn');
  const unknownWarnings = () =>
    warn.mock.calls.filter(([message]) => String(message).startsWith('migration state unknown: '));

  beforeAll(async () => {
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    warn.mockRestore();
  });

  const health = async () => (await request(app.getHttpServer()).get('/api/health').expect(200)).body;
  const answer = (migrations: string) => ({ status: 'ok', database: 'ok', migrations });

  it('gives up on a locked table and answers unknown', async () => {
    await database.db.transaction(async (tx) => {
      await tx.execute(sql`lock table drizzle.__drizzle_migrations in access exclusive mode`);
      expect(await health()).toEqual(answer('unknown'));
    });
    expect(unknownWarnings()).toHaveLength(1);
    expect(unknownWarnings()[0]?.[0]).toContain('statement timeout');
    // The timeout stayed in its own transaction and the next call reads again.
    expect(await health()).toEqual(answer('current'));
  });

  it('answers 200 with pending', async () => {
    await database.db.execute(
      sql`delete from drizzle.__drizzle_migrations
          where created_at = (select max(created_at) from drizzle.__drizzle_migrations)`,
    );
    expect(await health()).toEqual(answer('pending'));
  });

  it('answers 200 with unknown when the query fails, and logs why', async () => {
    warn.mockClear();
    await database.db.execute(sql`alter table drizzle.__drizzle_migrations rename column created_at to renamed`);
    expect(await health()).toEqual(answer('unknown'));
    expect(unknownWarnings()[0]?.[0]).toContain('created_at');
  });
});
