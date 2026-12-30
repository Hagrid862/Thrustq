import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp, createLogger } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { setCounts } from '../test/rate-limit.js';

const secrets = { apiKey: 'fake-api-key-7c1d', codeSecret: 'fake-sign-in-code-secret-for-the-log-test-93a1' };
const email = 'person@example.test';

// The production setup: Resend (with `fetch` stubbed) and JSON logs at debug level, against a real database.
describe.runIf(hasTestDatabase)('sign-in in production logs and error bodies', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let output = '';
  const fetchMock = vi.fn<typeof fetch>();

  /** The link token and the code from the email Resend was last asked to send. */
  const lastSent = () => {
    const init = fetchMock.mock.lastCall?.[1];
    const body = JSON.parse(String(init?.body)) as { text: string };
    const link = body.text.match(/^https:\/\/\S+$/m)?.[0] ?? '';
    const code = body.text.match(/^\d{6}$/m)?.[0] ?? '';
    return { token: new URL(link).hash.replace('#token=', ''), code };
  };

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      LOG_LEVEL: 'debug',
      DATABASE_URL: database.url,
      RESEND_API_KEY: secrets.apiKey,
      EMAIL_FROM: 'no-reply@mail.example.com',
      PUBLIC_APP_URL: 'https://app.thrustq.test',
      SIGN_IN_CODE_SECRET: secrets.codeSecret,
      TRUSTED_PROXY_HOPS: '1',
      // Two emails to one address in a row, then a limited request of its own (below).
      SIGN_IN_EMAIL_INTERVAL_SECONDS: '0',
      SIGN_IN_EMAIL_LIMIT: '2',
    });
    const capture = (chunk: string | Uint8Array) => {
      output += chunk.toString();
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture);
    vi.stubGlobal('fetch', fetchMock);

    await createUser(database.db, { email });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: createLogger(config) }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Logger.overrideLogger(false);
  });

  const expectNothingSensitive = (texts: string[], values: string[]) => {
    for (const text of texts) {
      for (const value of [...values, email, ...Object.values(secrets)]) expect(text).not.toContain(value);
    }
  };

  it('never logs the token, the code or the address when the email is sent', async () => {
    output = '';
    fetchMock.mockResolvedValue(new Response('{"id":"abc"}', { status: 200 }));

    const response = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email }).expect(200);

    await vi.waitFor(() => expect(output).toContain('/api/auth/sign-in'));
    const { token, code } = lastSent();
    expect(token).toHaveLength(43);
    expectNothingSensitive([output, response.text], [token, code]);
  });

  it('answers a failed delivery with 503, and logs and answers nothing sensitive', async () => {
    output = '';
    fetchMock.mockResolvedValue(new Response('{"name":"validation_error"}', { status: 422 }));

    const response = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email }).expect(503);

    expect(apiErrorSchema.parse(response.body).code).toBe('service_unavailable');
    await vi.waitFor(() => expect(output).toContain('sign_in_email_not_sent'));
    const { token, code } = lastSent();
    expectNothingSensitive([output, response.text], [token, code]);
  });

  it('answers a limited request with 429, and logs and answers nothing sensitive', async () => {
    // The tests above sent this address its two emails, in a window that may have ended since.
    await setCounts(database.db, { name: 'sign_in:email', windowSeconds: 3600 }, 2);
    output = '';
    const ip = '203.0.113.77';
    const response = await request(app.getHttpServer())
      .post('/api/auth/sign-in')
      .set('X-Forwarded-For', ip)
      .send({ email })
      .expect(429);

    expect(apiErrorSchema.parse(response.body).code).toBe('rate_limited');
    await vi.waitFor(() => expect(output).toContain('sign_in_rate_limited'));
    const emailHash = createHash('sha256').update(email).digest('hex');
    expectNothingSensitive([output, response.text], [ip, emailHash]);
  });

  it('never logs the token, the code, the address or the session when an email is confirmed', async () => {
    fetchMock.mockResolvedValue(new Response('{"id":"abc"}', { status: 200 }));
    // Its own address: the one above is over its limit by now.
    const address = 'confirming@example.test';
    await createUser(database.db, { email: address });
    const confirm = (body: object) =>
      request(app.getHttpServer()).post('/api/auth/sign-in/confirm').set('X-Forwarded-For', '198.51.100.9').send(body);
    const responses: string[] = [];
    const values: string[] = [];
    output = '';

    // A wrong code, then the right one, then the used link.
    await request(app.getHttpServer())
      .post('/api/auth/sign-in')
      .set('X-Forwarded-For', '198.51.100.9')
      .send({ email: address })
      .expect(200);
    const { token, code } = lastSent();
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    for (const body of [{ email: address, code: wrong }, { email: address, code }, { token }]) {
      const response = await confirm(body).expect(200);
      responses.push(response.text);
      const cookie = ([] as string[]).concat(response.headers['set-cookie'] ?? []).join('\n');
      const session = /__Host-thrustq_session=([\w-]+)/.exec(cookie)?.[1];
      if (session) values.push(session);
    }

    expect(values).toHaveLength(1);
    await vi.waitFor(() => expect(output.match(/sign_in_confirm\b/g)).toHaveLength(3));
    expectNothingSensitive([output, ...responses], [token, code, wrong, address, '198.51.100.9', ...values]);
  });

  it('never logs the address of an invite-only answer', async () => {
    output = '';
    await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email: 'stranger@example.test' }).expect(200);
    await vi.waitFor(() => expect(output).toContain('/api/auth/sign-in'));
    expect(output).not.toContain('stranger@example.test');
  });
});
