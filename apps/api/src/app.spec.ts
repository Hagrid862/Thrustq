import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { healthSchema } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp, openApiDocument } from './app.js';
import { AppModule } from './app.module.js';

describe('api', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(module.createNestApplication());
    await app.init();
  });

  afterAll(() => app.close());

  it('answers the health check', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);
    const health = healthSchema.parse(response.body);
    // CI provides a database, so there the real connection is tested.
    expect(health.database).toBe(process.env.DATABASE_URL ? 'ok' : 'not-configured');
  });

  it('describes every successful response with a schema', () => {
    const operations = Object.values(openApiDocument(app).paths).flatMap((path) => Object.values(path));
    expect(operations.length).toBeGreaterThan(0);
    for (const operation of operations) {
      const success = operation.responses['200'] ?? operation.responses['201'];
      expect(success.content['application/json'].schema).toBeDefined();
    }
  });

  // Fails when the committed contract is stale. Update it with `pnpm --filter @thrustq/api test -u`.
  it('matches the committed OpenAPI contract', async () => {
    await expect(`${JSON.stringify(openApiDocument(app), null, 2)}\n`).toMatchFileSnapshot('../openapi.json');
  });
});
