import 'reflect-metadata';
import { once } from 'node:events';
import { type AddressInfo, connect } from 'node:net';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  PULL_LINES_TYPE,
  parsePullResponse,
  pullLinesReader,
  pullResponseSchema,
} from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ActorResolver, TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { ServerBusyException } from '../common/errors.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { FIRST_SYNC_UNSENT_BYTES, FirstSyncGate } from './first-sync-gate.js';
import { PullService } from './pull.service.js';

// First syncs over HTTP when every place is taken (#616): the gate's own rules are in `first-sync-gate.spec.ts`.
describe.runIf(hasTestDatabase)('POST /api/sync/pull: first syncs at once', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let userId: string;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      FIRST_SYNC_CONCURRENCY: '1',
      FIRST_SYNC_WAIT_SECONDS: '0',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    workspaceId = (await createWorkspace(database.db)).id;
    userId = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
  });

  afterAll(async () => {
    await app?.close();
  });

  const pull = (cursor: string | null) =>
    request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId, cursor, held: { teams: [], projects: [] } });

  it('answers a first sync compressed, and frees the place once it is sent', async () => {
    for (let round = 0; round < 3; round++) {
      const response = await pull(null).set('accept-encoding', 'gzip').expect(200);
      expect(response.headers['content-encoding']).toBe('gzip');
      expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(pullResponseSchema.parse(response.body)).toMatchObject({ type: 'changes' });
    }
    const plain = await pull(null).set('accept-encoding', 'identity').expect(200);
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(pullResponseSchema.parse(plain.body)).toMatchObject({ type: 'changes' });
  });

  it('answers 503 with Retry-After while the places are taken, and still answers other pulls', async () => {
    const { body } = await pull(null).expect(200);
    const taken = await app.get(FirstSyncGate).enter('someone else', new AbortController().signal);
    try {
      const busy = await pull(null).expect(503);
      expect(busy.headers['retry-after']).toBe('5');
      expect(apiErrorSchema.parse(busy.body).code).toBe('service_unavailable');
      await pull((body as { cursor: string }).cursor).expect(200);
    } finally {
      taken.done();
    }
    await pull(null).expect(200);
  });

  it('sends the same answer a change a line to a client that asks for it', async () => {
    const whole = await pull(null).set('accept', 'application/json').expect(200);
    const lines = await pull(null)
      .set('accept', `${PULL_LINES_TYPE}, application/json`)
      .buffer(true)
      .parse((response, done) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        response.on('end', () => done(null, text));
      })
      .expect(200);
    expect(lines.headers['content-type']).toBe(`${PULL_LINES_TYPE}; charset=utf-8`);
    const reader = pullLinesReader();
    for (const line of (lines.body as string).trimEnd().split('\n')) reader.line(line);
    expect(reader.response()).toEqual(parsePullResponse(whole.body));
  });

  it('cuts the connection, and frees the place, when reading fails after the answer has started', async () => {
    const internals = app.get(PullService) as unknown as { snapshotBatches: () => AsyncGenerator<never[]> };
    vi.spyOn(internals, 'snapshotBatches').mockImplementationOnce(async function* () {
      // A turn of the event loop, as a read of the database takes: the status goes out before the failure.
      await new Promise((resolve) => setTimeout(resolve, 20));
      yield [];
      throw new Error('the database went away');
    });
    // No status to read: the answer never ended.
    await expect(pull(null).then()).rejects.toThrow();
    await pull(null).expect(200);
  });

  /** A first sync as bytes on a connection, so two can be sent one behind the other (HTTP pipelining). */
  const raw = (who: string) => {
    const payload = JSON.stringify({
      protocol_version: 1,
      workspace_id: workspaceId,
      cursor: null,
      held: { teams: [], projects: [] },
    });
    return [
      'POST /api/sync/pull HTTP/1.1',
      'Host: localhost',
      `${TEST_USER_HEADER}: ${who}`,
      'Content-Type: application/json',
      `Content-Length: ${Buffer.byteLength(payload)}`,
      '',
      payload,
    ].join('\r\n');
  };

  const open = async () => {
    const server = app.getHttpServer();
    if (!server.listening) await new Promise<void>((done) => server.listen(0, done));
    const socket = connect((server.address() as AddressInfo).port);
    socket.on('error', () => {});
    await once(socket, 'connect');
    return socket;
  };

  it('frees the place of an answer queued behind another when the connection drops', async () => {
    const other = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    Object.assign(app.get(CONFIG), { FIRST_SYNC_WAIT_SECONDS: 10 });
    const gate = app.get(FirstSyncGate);
    const done = vi.fn();
    const enter = gate.enter.bind(gate);
    const spy = vi.spyOn(gate, 'enter').mockImplementation(async (who, signal) => {
      const place = await enter(who, signal);
      if (who !== other) return place;
      return {
        ...place,
        built: (...args) => {
          done();
          place.built(...args);
        },
      };
    });
    // The first request waits for this place, so the answer to the second is queued behind it.
    const taken = await enter(userId, new AbortController().signal);
    taken.built(0, () => {});
    try {
      const socket = await open();
      socket.write(raw(userId) + raw(other));
      await vi.waitFor(() => expect(done).toHaveBeenCalled(), { timeout: 5000 });
      socket.destroy();
    } finally {
      taken.done();
      spy.mockRestore();
    }
    try {
      await vi.waitFor(() => pull(null).set(TEST_USER_HEADER, other).expect(200), { timeout: 15_000 });
    } finally {
      Object.assign(app.get(CONFIG), { FIRST_SYNC_WAIT_SECONDS: 0 });
    }
  }, 30_000);

  it('builds nothing for a client that left before its request was handled', async () => {
    const resolver = app.get(ActorResolver);
    const resolve = resolver.resolve.bind(resolver);
    let dropped: () => void = () => {};
    const spy = vi.spyOn(resolver, 'resolve').mockImplementation(async (incoming, response) => {
      const closed = once(incoming.socket, 'close');
      dropped();
      await closed;
      return resolve(incoming, response);
    });
    const pulls = vi.spyOn(app.get(PullService), 'pull');
    const entered = vi.spyOn(app.get(FirstSyncGate), 'enter');
    try {
      const socket = await open();
      dropped = () => socket.destroy();
      socket.write(raw(userId));
      await vi.waitFor(() => expect(entered).toHaveBeenCalled());
      await expect(entered.mock.results[0]?.value).rejects.toBeInstanceOf(ServerBusyException);
      expect(pulls).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      pulls.mockRestore();
      entered.mockRestore();
    }
  });

  it('drops the connection of an answer the gate cuts, and gives its place to the next', async () => {
    const other = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const gate = app.get(FirstSyncGate);
    const enter = gate.enter.bind(gate);
    const built = vi.fn();
    const spy = vi.spyOn(gate, 'enter').mockImplementationOnce(async (who, signal) => {
      const place = await enter(who, signal);
      return {
        ...place,
        // As if it were long enough to fill the room for unsent answers by itself.
        built: (_bytes, cut) => {
          place.built(FIRST_SYNC_UNSENT_BYTES, cut);
          built();
        },
      };
    });
    // More than a connection that nobody reads takes in.
    const filler = 'x'.repeat(1024 * 1024);
    const internals = app.get(PullService) as unknown as { snapshotBatches: () => AsyncGenerator<string[]> };
    const batches = vi.spyOn(internals, 'snapshotBatches').mockImplementationOnce(async function* () {
      for (let i = 0; i < 32; i++) yield [JSON.stringify({ entity: 'issue', op: 'upsert', row: { filler } })];
    });
    const socket = await open();
    const closed = once(socket, 'close');
    let answer = '';
    try {
      socket.write(raw(userId));
      socket.pause();
      await vi.waitFor(() => expect(built).toHaveBeenCalled(), { timeout: 10_000 });
      // Long past the time the answer was allowed.
      const late = Date.now() + 365 * 24 * 60 * 60 * 1000;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(late);
      try {
        await pull(null).set(TEST_USER_HEADER, other).expect(200);
      } finally {
        clock.mockRestore();
      }
      socket.setEncoding('latin1');
      socket.on('data', (chunk: string) => (answer = (answer + chunk).slice(-16)));
      socket.resume();
      await closed;
      // The last chunk of a whole answer never came.
      expect(answer.endsWith('0\r\n\r\n')).toBe(false);
    } finally {
      socket.destroy();
      spy.mockRestore();
      batches.mockRestore();
    }
  }, 30_000);

  it('reports no error when the client leaves before the answer starts', async () => {
    const errors = vi.spyOn(Logger.prototype, 'error');
    const gate = app.get(FirstSyncGate);
    const enter = gate.enter.bind(gate);
    const socket = await open();
    const spy = vi.spyOn(gate, 'enter').mockImplementationOnce(async (who, signal) => {
      const place = await enter(who, signal);
      const left = new Promise((done) => signal.addEventListener('abort', done, { once: true }));
      socket.destroy();
      await left;
      return place;
    });
    try {
      socket.write(raw(userId));
      await vi.waitFor(() => expect(spy).toHaveBeenCalled());
      // Its place is free again once it has given up.
      await vi.waitFor(() => pull(null).expect(200), { timeout: 5000 });
      expect(errors).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      errors.mockRestore();
    }
  });

  it('frees the place when the pull fails', async () => {
    const stranger = (await createWorkspaceMember(database.db, {})).userId;
    for (let round = 0; round < 2; round++) await pull(null).set(TEST_USER_HEADER, stranger).expect(404);
    await pull(null).expect(200);
  });
});
