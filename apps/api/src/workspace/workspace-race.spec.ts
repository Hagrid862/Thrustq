import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { workspace } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';

// The first user (D17) on an empty database of its own: several people who aren't allowlisted create a workspace at
// the same moment, and exactly one of them gets it.

describe.runIf(hasTestDatabase)('POST /api/workspaces, racing first users', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url, SIGN_IN_ALLOWLIST: '' });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  it('gives exactly one workspace to parallel creations by different people', async () => {
    const people = await Promise.all([1, 2, 3, 4, 5].map(() => createUser(database.db)));
    const responses = await Promise.all(
      people.map((person, n) =>
        request(app.getHttpServer())
          .post('/api/workspaces')
          .set(TEST_USER_HEADER, person.id)
          .send({ name: `Racer ${n}` }),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([201, 403, 403, 403, 403]);
    const { rows } = await database.db.execute<{ n: number }>(sql`select count(*)::int as n from ${workspace}`);
    expect(rows[0]?.n).toBe(1);
  });
});
