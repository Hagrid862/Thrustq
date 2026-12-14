import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { HSTS } from './security-headers.js';

/** Every response of the API, whatever its status. */
const expected = {
  'content-security-policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

describe.runIf(hasTestDatabase)('security headers and cookie flags of the API (#222)', () => {
  const database = setupTestDatabase();
  const apps: INestApplication[] = [];

  async function start(appUrl: string) {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: appUrl,
      SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    const app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    apps.push(app);
    return app;
  }

  let secure: INestApplication;
  let local: INestApplication;
  beforeAll(async () => {
    secure = await start('https://app.thrustq.test');
    local = await start('http://localhost:3000');
  });
  afterAll(() => Promise.all(apps.map((app) => app.close())));

  it.each([
    ['a success', (app: INestApplication) => request(app.getHttpServer()).get('/api/health'), 200],
    ['a missing session', (app: INestApplication) => request(app.getHttpServer()).get('/api/auth/me'), 401],
    ['an unknown route', (app: INestApplication) => request(app.getHttpServer()).get('/api/nope'), 404],
    [
      'a refused Origin',
      (app: INestApplication) =>
        request(app.getHttpServer()).post('/api/auth/sign-out').set('Origin', 'https://evil.test'),
      403,
    ],
    [
      'a bad body',
      (app: INestApplication) => request(app.getHttpServer()).post('/api/auth/sign-in').send({ email: 1 }),
      400,
    ],
  ] as const)('sets the headers on %s', async (_name, call, status) => {
    const response = await call(secure);
    expect(response.status).toBe(status);
    expect(response.headers).toMatchObject(expected);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('allows nothing in the Content-Security-Policy: no script, no frame, no inline anything', () => {
    const policy = expected['content-security-policy'];
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toMatch(/unsafe|\*/);
  });

  it('sends Strict-Transport-Security only when the app is served over https', async () => {
    expect((await request(secure.getHttpServer()).get('/api/health')).headers['strict-transport-security']).toBe(HSTS);
    expect((await request(local.getHttpServer()).get('/api/health')).headers['strict-transport-security']).toBe(
      undefined,
    );
  });

  describe('the session cookie', () => {
    const cookieOf = (response: request.Response, name: string) =>
      ([] as string[]).concat(response.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${name}=`));

    it('is cleared with the flags it was set with: Secure, HttpOnly, SameSite=Lax, Path=/, no Domain', async () => {
      const response = await request(secure.getHttpServer()).post('/api/auth/sign-out').expect(200);
      const cleared = cookieOf(response, '__Host-thrustq_session');
      expect(cleared).toMatch(/Path=\//);
      expect(cleared).toMatch(/; HttpOnly/);
      expect(cleared).toMatch(/; Secure/);
      expect(cleared).toMatch(/; SameSite=Lax/);
      expect(cleared).not.toMatch(/Domain=/i);
      // Cleared: expired in the past.
      expect(new Date(/Expires=([^;]+)/.exec(cleared ?? '')?.[1] ?? '').getTime()).toBeLessThan(Date.now());
    });

    it('is not Secure, and not __Host- prefixed, on a local http app, but still HttpOnly and Lax', async () => {
      const response = await request(local.getHttpServer()).post('/api/auth/sign-out').expect(200);
      const cleared = cookieOf(response, 'thrustq_session');
      expect(cleared).toMatch(/; HttpOnly/);
      expect(cleared).toMatch(/; SameSite=Lax/);
      expect(cleared).not.toMatch(/Secure/);
      expect(cookieOf(response, '__Host-thrustq_session')).toBeUndefined();
    });
  });
});
