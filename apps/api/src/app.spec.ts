import 'reflect-metadata';
import { type INestApplication, Logger } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, exampleSchema, healthSchema } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from './actor/actor-resolver.js';
import { configureApp, openApiDocument } from './app.js';
import { AppModule } from './app.module.js';
import { CONFIG, loadConfig } from './config/config.js';
import { hasTestDatabase, setupTestDatabase } from './test/database.js';

const visibleId = '0193c3a0-0000-7000-8000-000000000001';
const hiddenId = '0193c3a0-0000-7000-8000-000000000002';
const missingId = '0193c3a0-0000-7000-8000-0000000000ff';
const exampleUserId = '0193c3a0-0000-7000-8000-000000000a01';

describe('api', () => {
  let app: INestApplication;
  // The app gets this file's own database, never the one DATABASE_URL names.
  const database = hasTestDatabase ? setupTestDatabase() : undefined;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database?.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app.close());

  it('answers the health check', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);
    const health = healthSchema.parse(response.body);
    // CI always provides a database, so there the real connection is tested.
    expect(health.database).toBe(hasTestDatabase ? 'ok' : 'not-configured');
    expect(health.migrations).toBe(hasTestDatabase ? 'current' : 'unknown');
  });

  it('gives every response a request ID, and keeps a safe one from the caller', async () => {
    const generated = await request(app.getHttpServer()).get('/api/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const kept = await request(app.getHttpServer()).get('/api/health').set('x-request-id', 'proxy-123');
    expect(kept.headers['x-request-id']).toBe('proxy-123');
    const replaced = await request(app.getHttpServer()).get('/api/health').set('x-request-id', 'bad id\twith spaces');
    // A generated ID is hex, so it may contain the letters of "bad": check its shape, not the absence of a word.
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(replaced.headers['x-request-id']).not.toMatch(/\s/);
  });

  describe('the example routes', () => {
    // They need a session like every route that isn't public (actor/actor.spec.ts tests the real cookie).
    const signedIn = () => {
      const agent = request.agent(app.getHttpServer());
      agent.set(TEST_USER_HEADER, exampleUserId);
      return agent;
    };

    it('return a valid input', async () => {
      const response = await signedIn().get(`/api/examples/${visibleId}`).expect(200);
      expect(exampleSchema.parse(response.body).id).toBe(visibleId);
    });

    it('create from a validated body', async () => {
      const response = await signedIn()
        .post('/api/examples')
        .send({ title: '  Trimmed  ', status: 'backlog' })
        .expect(201);
      expect(exampleSchema.parse(response.body)).toMatchObject({ title: 'Trimmed', status: 'backlog' });
    });

    it('reject an invalid body with the validation error', async () => {
      const response = await signedIn().post('/api/examples').send({ title: '', status: 'nope' }).expect(400);
      const error = apiErrorSchema.parse(response.body);
      expect(error.code).toBe('validation_failed');
      expect(error.issues?.map((issue) => issue.path)).toEqual([['title'], ['status']]);
      expect(error.requestId).toBe(response.headers['x-request-id']);
    });

    it('reject an invalid path parameter with the validation error', async () => {
      const response = await signedIn().get('/api/examples/not-a-uuid').expect(400);
      expect(apiErrorSchema.parse(response.body)).toMatchObject({
        code: 'validation_failed',
        issues: [{ path: ['id'] }],
      });
    });

    it('answer something hidden exactly like something missing', async () => {
      const hidden = await signedIn().get(`/api/examples/${hiddenId}`).expect(404);
      const missing = await signedIn().get(`/api/examples/${missingId}`).expect(404);
      const withoutRequestId = ({ requestId: _, ...rest }: Record<string, unknown>) => rest;
      expect(withoutRequestId(hidden.body)).toEqual(withoutRequestId(missing.body));
      expect(apiErrorSchema.parse(hidden.body)).toMatchObject({ code: 'not_found', message: 'Not found' });
    });
  });

  it('logs the full path without the query string, also for an unknown route', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    try {
      await request(app.getHttpServer()).get('/api/nothing-here?token=secret').expect(404);
      await vi.waitFor(() => expect(log).toHaveBeenCalled());
      const line = log.mock.calls.map(([message]) => message).find((message) => message?.status === 404);
      expect(line).toMatchObject({ method: 'GET', path: '/api/nothing-here', status: 404 });
    } finally {
      log.mockRestore();
    }
  });

  it('answers an unknown route and malformed JSON with the error body', async () => {
    const unknown = await request(app.getHttpServer()).get('/api/nothing-here').expect(404);
    expect(apiErrorSchema.parse(unknown.body).code).toBe('not_found');
    const malformed = await request(app.getHttpServer())
      .post('/api/examples')
      .set('content-type', 'application/json')
      .send('{"title":')
      .expect(400);
    expect(apiErrorSchema.parse(malformed.body).code).toBe('bad_request');
  });

  it('gives every body, query and path parameter a schema', () => {
    const validated = new Set<number>([RouteParamtypes.BODY, RouteParamtypes.QUERY, RouteParamtypes.PARAM]);
    let checked = 0;
    for (const module of app.get(ModulesContainer).values()) {
      for (const { metatype } of module.controllers.values()) {
        if (!metatype) continue;
        for (const method of Object.getOwnPropertyNames(metatype.prototype)) {
          const args: Record<string, { schema?: unknown }> =
            Reflect.getMetadata(ROUTE_ARGS_METADATA, metatype, method) ?? {};
          for (const [key, arg] of Object.entries(args)) {
            const [type] = key.split(':');
            if (!validated.has(Number(type))) continue;
            checked++;
            expect(arg.schema, `${metatype.name}.${method} argument ${key}`).toBeDefined();
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('describes every successful response with a schema, and errors with ApiError', () => {
    const document = openApiDocument(app);
    const operations = Object.values(document.paths).flatMap((path) => Object.values(path));
    expect(operations.length).toBeGreaterThan(0);
    for (const operation of operations) {
      const success = operation.responses['200'] ?? operation.responses['201'];
      // A picture (#700), an attached file (#701) and the live events are the answers that are not JSON.
      const { content } = success;
      const answer =
        content['application/json'] ??
        content['image/*'] ??
        content['application/octet-stream'] ??
        content['text/event-stream'];
      expect(answer.schema).toBeDefined();
      expect(operation.responses.default.content['application/json'].schema.$ref).toBe('#/components/schemas/ApiError');
      const responses: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }> =
        operation.responses;
      for (const [status, response] of Object.entries(responses)) {
        if (!/^[45]\d\d$/.test(status)) continue;
        expect(response.content?.['application/json']?.schema?.$ref, status).toBe('#/components/schemas/ApiError');
      }
    }
    // The health check declares its 503, so the loop above checks a declared error status.
    expect(document.paths['/api/health']?.get?.responses['503']).toBeDefined();
    expect(document.components?.schemas?.ApiError).toBeDefined();
  });

  // Fails when the committed contract is stale. Update it with `pnpm --filter @thrustq/api test -u`.
  it('matches the committed OpenAPI contract', async () => {
    await expect(`${JSON.stringify(openApiDocument(app), null, 2)}\n`).toMatchFileSnapshot('../openapi.json');
  });
});
