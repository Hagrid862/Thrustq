import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema } from '@thrustq/shared';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, type Config, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspaceMember } from '../test/factories.js';
import {
  ActorResolver,
  actorResolverFor,
  NoSessionActorResolver,
  TEST_USER_HEADER,
  TestHeaderActorResolver,
} from './actor-resolver.js';

const userId = '0193f100-0000-7000-8000-000000000001';
const withHeader = (value: string) => ({ headers: { [TEST_USER_HEADER]: value } }) as unknown as Request;

describe('the test-only actor resolver', () => {
  it('is used in tests only', () => {
    expect(actorResolverFor({ NODE_ENV: 'test' })).toBeInstanceOf(TestHeaderActorResolver);
    expect(actorResolverFor({ NODE_ENV: 'development' })).toBeInstanceOf(NoSessionActorResolver);
    expect(actorResolverFor({ NODE_ENV: 'production' })).toBeInstanceOf(NoSessionActorResolver);
  });

  it('cannot be made outside tests', () => {
    expect(() => new TestHeaderActorResolver({ NODE_ENV: 'production' })).toThrow(/NODE_ENV=test/);
    expect(() => new TestHeaderActorResolver({ NODE_ENV: 'development' })).toThrow(/NODE_ENV=test/);
  });

  it('answers nobody if the environment changes after it was made', async () => {
    const config: { NODE_ENV: Config['NODE_ENV'] } = { NODE_ENV: 'test' };
    const resolver = new TestHeaderActorResolver(config);
    expect(await resolver.resolve(withHeader(userId))).toEqual({ userId });
    config.NODE_ENV = 'production';
    expect(await resolver.resolve(withHeader(userId))).toBeNull();
  });

  it('takes only a lowercase UUID', async () => {
    const resolver = new TestHeaderActorResolver({ NODE_ENV: 'test' });
    expect(await resolver.resolve(withHeader(userId.toUpperCase()))).toBeNull();
    expect(await resolver.resolve(withHeader('x'))).toBeNull();
    expect(await resolver.resolve({ headers: {} } as Request)).toBeNull();
  });
});

describe.runIf(hasTestDatabase)('the API in production', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: database.url,
      RESEND_API_KEY: 're_test_not_used',
      EMAIL_FROM: 'Thrustq <noreply@example.test>',
      PUBLIC_APP_URL: 'https://thrustq.example.test',
      SIGN_IN_CODE_SECRET: 'a-production-like-secret-for-this-test-only-0123456789',
      TRUSTED_PROXY_HOPS: '1',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  it('ignores the test header: a push is 401 even for a real member', async () => {
    expect(app.get(ActorResolver)).toBeInstanceOf(NoSessionActorResolver);
    const member = await createWorkspaceMember(database.db);
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, member.userId)
      .send({ protocol_version: 1, workspace_id: member.workspaceId, client_id: userId, mutations: [] })
      .expect(401);
    expect(apiErrorSchema.parse(response.body)).toMatchObject({ code: 'unauthorized', message: 'Sign in to continue' });
  });
});
