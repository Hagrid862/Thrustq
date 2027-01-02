import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GITHUB_WEBHOOK_MAX_BYTES } from '@thrustq/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from './app.js';
import { AppModule } from './app.module.js';
import { CONFIG, loadConfig } from './config/config.js';
import { hasTestDatabase, setupTestDatabase } from './test/database.js';

// The integrations' webhooks are public, so what a sender without a secret can make the API read is bounded before any
// signature is looked at. Each delivery here goes to an integration that doesn't exist and carries no signature: a
// body within the limit gets as far as that check (401), one over it is refused while it is read (400).

describe.runIf(hasTestDatabase)('the size limit of signed deliveries', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    // The GitHub App's webhook is a route only where the app is on.
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: database.url, GITHUB_APP: 'on' });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app?.close();
  });

  /** Sends `body` as written: with a `Content-Length`, or in chunks, which says nothing about the size up front. */
  function send(path: string, body: Buffer, headers: Record<string, string>, chunked = false): Promise<number> {
    return new Promise((resolve, reject) => {
      const call = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path,
          headers: chunked ? headers : { ...headers, 'content-length': String(body.length) },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      );
      // The server may answer and stop reading before all of it is written.
      call.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE' && error.code !== 'ECONNRESET') reject(error);
      });
      if (chunked) {
        for (let at = 0; at < body.length; at += 64 * 1024) call.write(body.subarray(at, at + 64 * 1024));
        call.end();
      } else {
        call.end(body);
      }
    });
  }

  const within = Buffer.alloc(1024, 'x');
  const over = Buffer.alloc(GITHUB_WEBHOOK_MAX_BYTES + 1, 'x');

  describe.each(['github', 'github-app', 'gitlab', 'sentry'])('%s', (integration) => {
    const path = () => `/api/integrations/${integration}/${randomUUID()}/webhook`;

    it.each(['application/json', 'application/x-www-form-urlencoded', 'text/plain', 'application/octet-stream'])(
      'refuses an oversized %s body before the signature',
      async (type) => {
        expect(await send(path(), within, { 'content-type': type })).toBe(401);
        expect(await send(path(), over, { 'content-type': type })).toBe(400);
      },
    );

    it('refuses an oversized body that has no content type, is sent in chunks, or is compressed', async () => {
      expect(await send(path(), over, {})).toBe(400);
      expect(await send(path(), over, { 'content-type': 'application/json' }, true)).toBe(400);
      // Small on the wire, over the limit once read: the limit counts what is read.
      expect(await send(path(), gzipSync(over), { 'content-encoding': 'gzip' })).toBe(400);
    });

    it('limits the other spellings of the path the route answers', async () => {
      const id = randomUUID();
      for (const other of [
        `/API/Integrations/${integration.toUpperCase()}/${id}/WEBHOOK`,
        `/api/integrations/${integration}/${id}/webhook/`,
        `/api/integrations/${integration}/${id}/webhook?query=1`,
      ]) {
        expect(await send(other, over, { 'content-type': 'application/json' })).toBe(400);
      }
    });
  });
});
