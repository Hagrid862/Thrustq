import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { carryCounts } from '../test/rate-limit.js';
import { INVITATION_LOOKUP_LIMIT } from './invitation-accept.service.js';
import { createInvitationToken } from './invitation-token.js';

// The public lookup is limited per client IP. In a file of its own: the counter is per IP, and every request of a
// test file comes from the same one.

describe.runIf(hasTestDatabase)('invitation lookup limit', { timeout: 30_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  it('refuses lookups over the limit with 429 and Retry-After', async () => {
    const lookup = () =>
      request(app.getHttpServer()).post('/api/invitations/lookup').send({ token: createInvitationToken() });
    for (let count = 0; count < INVITATION_LOOKUP_LIMIT.limit; count++) {
      await lookup().expect(404);
      await carryCounts(database.db, INVITATION_LOOKUP_LIMIT);
    }
    const refused = await lookup().expect(429);
    expect(apiErrorSchema.parse(refused.body).code).toBe('rate_limited');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });
});

// An IPv6 client has a whole /64 to itself, so the limit counts the /64 like every other per-IP limit (#223).
describe.runIf(hasTestDatabase)('invitation lookup limit, IPv6 clients', { timeout: 30_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: database.url, TRUSTED_PROXY_HOPS: '1' });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  it('counts the addresses of one /64 together, and another /64 separately', async () => {
    const lookupFrom = (address: string) =>
      request(app.getHttpServer())
        .post('/api/invitations/lookup')
        .set('X-Forwarded-For', address)
        .send({ token: createInvitationToken() });
    for (let count = 0; count < INVITATION_LOOKUP_LIMIT.limit; count++) {
      await lookupFrom(`2001:db8:1:1::${count + 1}`).expect(404);
      await carryCounts(database.db, INVITATION_LOOKUP_LIMIT);
    }
    await lookupFrom('2001:db8:1:1:ffff::1').expect(429);
    await lookupFrom('2001:db8:1:2::1').expect(404);
  });
});
