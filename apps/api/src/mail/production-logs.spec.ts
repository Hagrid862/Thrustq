import 'reflect-metadata';
import { Controller, type INestApplication, Logger, Post } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp, createLogger } from '../app.js';
import { ApiExceptionFilter } from '../common/errors.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { ConfigModule } from '../config/config.module.js';
import { MailModule } from './mail.module.js';
import { MailService } from './mail.service.js';

const secrets = {
  token: 'secret-link-token-4f9a',
  code: '918273',
  apiKey: 'fake-api-key-51c2',
  recipient: 'person@example.test',
};

// Stands in for the sign-in request endpoint (#171).
@Controller('send')
class SendController {
  constructor(private readonly mail: MailService) {}

  @Post()
  async send() {
    await this.mail.sendSignInEmail({
      to: secrets.recipient,
      link: `https://app.example.com/sign-in/confirm?token=${secrets.token}`,
      code: secrets.code,
      expiresInMinutes: 15,
    });
  }
}

describe('production logs', () => {
  let app: INestApplication;
  let output = '';
  const fetchMock = vi.fn<typeof fetch>();

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      LOG_LEVEL: 'debug',
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      RESEND_API_KEY: secrets.apiKey,
      EMAIL_FROM: 'no-reply@mail.example.com',
      PUBLIC_APP_URL: 'https://app.example.com',
      SIGN_IN_CODE_SECRET: 'fake-sign-in-code-secret-0123456789abcdef',
      TRUSTED_PROXY_HOPS: '0',
    });
    const capture = (chunk: string | Uint8Array) => {
      output += chunk.toString();
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture);
    vi.stubGlobal('fetch', fetchMock);

    const module = await Test.createTestingModule({
      imports: [ConfigModule, MailModule],
      controllers: [SendController],
      providers: [{ provide: APP_FILTER, useClass: ApiExceptionFilter }],
    })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    // The logger the server starts with.
    app = configureApp(module.createNestApplication({ logger: createLogger(config) }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Logger.overrideLogger(false);
  });

  it.each([
    ['accepted', 201, () => fetchMock.mockResolvedValue(new Response('{"id":"abc"}', { status: 200 }))],
    [
      'refused',
      500,
      () =>
        fetchMock.mockResolvedValue(
          new Response(JSON.stringify({ name: 'validation_error', message: Object.values(secrets).join(' ') }), {
            status: 422,
          }),
        ),
    ],
    ['not delivered', 500, () => fetchMock.mockRejectedValue(new TypeError(Object.values(secrets).join(' ')))],
  ])('never hold the token, the code, the key or the address when an email is %s', async (_, status, answer) => {
    output = '';
    answer();

    const response = await request(app.getHttpServer()).post('/api/send').expect(status);

    // The request was logged, so an empty capture can't pass this test.
    await vi.waitFor(() => expect(output).toContain('/api/send'));
    for (const secret of Object.values(secrets)) {
      expect(output).not.toContain(secret);
      expect(response.text).not.toContain(secret);
    }
  });
});
