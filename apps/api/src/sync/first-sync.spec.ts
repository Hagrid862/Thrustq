import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  PULL_LINES_TYPE,
  parsePullResponse,
  pullLinesReader,
  pullResponseSchema,
  SYNC_USER_HEADER,
} from '@thrustq/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { SessionService } from '../auth/session.service.js';
import { SessionCookie } from '../auth/session-cookie.js';
import { ServerBusyException } from '../common/errors.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { transaction } from '../database/database.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createIssue,
  createProject,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { FIRST_SYNC_UNSENT_BYTES, FirstSyncGate } from './first-sync-gate.js';
import { ProtocolVersionInterceptor } from './protocol-version.interceptor.js';
import { LARGE_PULL_CHANGES, LARGE_PULL_ROWS, PullService } from './pull.service.js';
import { ANSWER_PACE } from './sync.controller.js';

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

  type Held = { teams: string[]; projects: string[] };
  const nothing: Held = { teams: [], projects: [] };

  /** A pull from an earlier web build, which names no person. */
  const earlierPull = (cursor: string | null, who = userId, held = nothing) =>
    request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, who)
      .send({ protocol_version: 1, workspace_id: workspaceId, cursor, held });

  const pull = (cursor: string | null, who = userId, held = nothing) =>
    earlierPull(cursor, who, held).set(SYNC_USER_HEADER, who);

  const takePlace = () => app.get(FirstSyncGate).enter('someone else', new AbortController().signal);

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
      `${SYNC_USER_HEADER}: ${who}`,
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
      await vi.waitFor(() => pull(null, other).expect(200), { timeout: 15_000 });
    } finally {
      Object.assign(app.get(CONFIG), { FIRST_SYNC_WAIT_SECONDS: 0 });
    }
  }, 30_000);

  it('builds nothing for a client that left before its request was handled', async () => {
    // The client leaves once the body has been read, and before the route runs.
    const intercept = ProtocolVersionInterceptor.prototype.intercept;
    let dropped: () => void = () => {};
    async function leaving(this: ProtocolVersionInterceptor, ...[context, next]: Parameters<typeof intercept>) {
      const closed = once(context.switchToHttp().getRequest<IncomingMessage>().socket, 'close');
      dropped();
      await closed;
      return intercept.call(this, context, next);
    }
    // Nest takes a promise of the stream too.
    const spy = vi
      .spyOn(ProtocolVersionInterceptor.prototype, 'intercept')
      .mockImplementation(leaving as unknown as typeof intercept);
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
        await pull(null, other).expect(200);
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
    for (let round = 0; round < 2; round++) await pull(null, stranger).expect(404);
    await pull(null).expect(200);
  });

  /** Runs `during` while every place is taken, then frees it and returns what `during` started. */
  async function whileTaken<T>(during: () => Promise<T>): Promise<T> {
    const taken = await takePlace();
    try {
      return await during();
    } finally {
      taken.done();
    }
  }

  /** Sends a request now and resolves once it waits in line. */
  async function inLine(test: request.Test, who = userId) {
    const gate = app.get(FirstSyncGate);
    const before = gate.waitingFor(who);
    const answered = test.then((response) => response);
    // A test may expect it to fail, and looks later.
    answered.catch(() => {});
    await vi.waitFor(() => expect(gate.waitingFor(who)).toBeGreaterThan(before), { timeout: 5000 });
    return { answered };
  }

  it.each(['gzip', 'identity'])(
    'holds the answer for an earlier web build until its turn, instead of a 503: %s',
    async (encoding) => {
      const { answered } = await whileTaken(() => inLine(earlierPull(null).set('accept-encoding', encoding)));
      const response = await answered;
      expect(response.status).toBe(200);
      expect(pullResponseSchema.parse(response.body)).toMatchObject({ type: 'changes' });
    },
  );

  it('holds only so many requests of one person, and none for one who is not a member', async () => {
    const stranger = (await createWorkspaceMember(database.db, {})).userId;
    const held = await whileTaken(async () => {
      await earlierPull(null, stranger).expect(404);
      const waiting = [];
      for (let i = 0; i < 4; i++) waiting.push(await inLine(earlierPull(null)));
      await earlierPull(null).expect(503);
      return waiting;
    });
    for (const { answered } of held) expect((await answered).status).toBe(200);
  });

  it('makes a pull that bootstraps a large project wait its turn, and answers it the same', async () => {
    const project = await createProject(database.db, { workspaceId });
    const issue = await createIssue(database.db, { projectId: project.id });
    const first = await createComment(database.db, { issueId: issue.id });
    const current = (await pull(null).expect(200)).body as { cursor: string };
    const held = async (projects: string[]) => {
      const all = (await pull(null).expect(200)).body as { bootstrap: Held };
      return { teams: all.bootstrap.teams, projects: all.bootstrap.projects.filter((id) => !projects.includes(id)) };
    };
    const without = await held([project.id]);
    const whole = await held([]);
    // Small, so at once, taken places or not.
    await whileTaken(() => pull(current.cursor, userId, without).expect(200));

    await database.db.execute(sql`
      insert into comment
      select (jsonb_populate_record(c, jsonb_build_object('id', uuidv7()))).*
      from comment c, generate_series(1, ${LARGE_PULL_ROWS})
      where c.id = ${first.id}
    `);
    await whileTaken(async () => {
      await pull(current.cursor, userId, without).expect(503);
      // Held whole, the same project is not read, however large.
      await pull(current.cursor, userId, whole).expect(200);
    });
    const answer = await pull(current.cursor, userId, without).expect(200);
    const expected = await app
      .get(PullService)
      .pull(userId, { protocol_version: 1, workspace_id: workspaceId, cursor: current.cursor, held: without });
    expect(parsePullResponse(answer.body)).toEqual(parsePullResponse(expected));
    // Writes 10,000 rows and reads them several times: close to the default limit on a shared runner.
  }, 30_000);

  it('makes a pull that is far behind wait its turn', async () => {
    // As if this many changes had been written since the client's cursor.
    // Only the number moves: the rows of so many changes are not needed to see who waits.
    const counter = sql.identifier('workspace_counter');
    await database.db.execute(
      sql`update ${counter} set last_seq = last_seq + ${LARGE_PULL_CHANGES + 1} where workspace_id = ${workspaceId}`,
    );
    // A client that holds every scope, so nothing is bootstrapped.
    const { cursor, bootstrap } = (await pull(null).expect(200)).body as { cursor: string; bootstrap: Held };
    const { teams, projects } = bootstrap;
    const behind = (by: number) => pull(String(Number(cursor) - by), userId, { teams, projects });
    await whileTaken(async () => {
      await behind(LARGE_PULL_CHANGES + 1).expect(503);
      await behind(LARGE_PULL_CHANGES).expect(200);
      // An earlier build with a copy is not held: it could not send its own changes meanwhile.
      await earlierPull(String(Number(cursor) - LARGE_PULL_CHANGES - 1), userId, { teams, projects }).expect(503);
    });
    await behind(LARGE_PULL_CHANGES + 1).expect(200);
  });

  /** A first sync of a person signed in with a cookie, as from a web build that names no person or one that does. */
  async function signedIn(earlier: boolean) {
    const sessions = app.get(SessionService);
    const { token } = await transaction(database.db, (tx) => sessions.create(tx, userId, undefined));
    const test = request(app.getHttpServer())
      .post('/api/sync/pull')
      .set('cookie', `${app.get(SessionCookie).name}=${token}`)
      .send({ protocol_version: 1, workspace_id: workspaceId, cursor: null, held: nothing });
    if (!earlier) test.set(SYNC_USER_HEADER, userId);
    return { test, signOut: () => sessions.signOut(token) };
  }

  it('reads nothing for a held pull whose session ended while it waited', async () => {
    const reads = vi.spyOn(app.get(PullService), 'firstSync');
    try {
      const { test, signOut } = await signedIn(true);
      const { answered } = await whileTaken(async () => {
        const held = await inLine(test);
        await signOut();
        return held;
      });
      // Its status had gone out, so the connection is cut.
      await expect(answered).rejects.toThrow();
      expect(reads).not.toHaveBeenCalled();
      await pull(null).expect(200);
    } finally {
      reads.mockRestore();
    }
  });

  it.each([true, false])('answers a pull that waited by its session then: signed out %s', async (signsOut) => {
    Object.assign(app.get(CONFIG), { FIRST_SYNC_WAIT_SECONDS: 10 });
    try {
      const { test, signOut } = await signedIn(false);
      const { answered } = await whileTaken(async () => {
        const waiting = await inLine(test);
        if (signsOut) await signOut();
        return waiting;
      });
      expect((await answered).status).toBe(signsOut ? 401 : 200);
    } finally {
      Object.assign(app.get(CONFIG), { FIRST_SYNC_WAIT_SECONDS: 0 });
    }
  });

  it.each([
    ['held', 'application/json'],
    ['slow to build', 'application/json'],
    ['slow to build', PULL_LINES_TYPE],
  ])('keeps the connection of an answer that is %s busy until it is read: %s', async (why, accept) => {
    const pace = { ...ANSWER_PACE };
    Object.assign(ANSWER_PACE, { quietAfterMs: 50, padEveryMs: 20 });
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    const internals = app.get(PullService) as unknown as { snapshotBatches: () => AsyncGenerator<string[]> };
    const change = (size: number) =>
      JSON.stringify({ entity: 'issue', op: 'upsert', row: { filler: 'x'.repeat(size) } });
    const batches = vi.spyOn(internals, 'snapshotBatches').mockImplementationOnce(async function* () {
      // Long enough to be handed on at once, so bytes follow between two changes too.
      yield [change(300 * 1024)];
      await released;
      yield [change(1)];
    });
    const taken = why === 'held' ? await takePlace() : null;
    // So a failure names its cause: the app's log is off in tests.
    const errors = vi.spyOn(Logger.prototype, 'error');
    try {
      const server = app.getHttpServer();
      if (!server.listening) await new Promise<void>((done) => server.listen(0, done));
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/sync/pull`, {
        method: 'POST',
        headers: {
          [TEST_USER_HEADER]: userId,
          ...(why === 'held' ? {} : { [SYNC_USER_HEADER]: userId }),
          accept,
          'accept-encoding': 'identity',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ protocol_version: 1, workspace_id: workspaceId, cursor: null, held: nothing }),
      });
      // The status is here before the answer is built.
      expect({ status: response.status, errors: errors.mock.calls }).toEqual({ status: 200, errors: [] });
      taken?.done();
      const reader = (response.body as ReadableStream<Uint8Array>).getReader();
      const decoder = new TextDecoder();
      let text = '';
      const next = async () => {
        const { done, value } = await reader.read();
        text += decoder.decode(value, { stream: true });
        return !done;
      };
      // The first change, and bytes that go on coming while the next is read.
      while (text.length < 300 * 1024) expect(await next()).toBe(true);
      const sofar = text.length;
      while (text.length < sofar + 5) expect(await next()).toBe(true);
      release();
      while (await next());
      if (accept === PULL_LINES_TYPE) {
        const lines = text
          .trimEnd()
          .split('\n')
          .map((line) => JSON.parse(line) as unknown);
        expect(lines).toHaveLength(4);
        expect(lines.at(-1)).toEqual({ end: 2 });
      } else expect((JSON.parse(text) as { changes: unknown[] }).changes).toHaveLength(2);
    } finally {
      release();
      taken?.done();
      batches.mockRestore();
      errors.mockRestore();
      Object.assign(ANSWER_PACE, pace);
    }
  });

  /** Records how each place taken from here on ends. */
  function places() {
    const gate = app.get(FirstSyncGate);
    const enter = gate.enter.bind(gate);
    const done = vi.fn();
    const built = vi.fn();
    const spy = vi.spyOn(gate, 'enter').mockImplementation(async (who, signal) => {
      const place = await enter(who, signal);
      return {
        built: (...args) => {
          place.built(...args);
          built();
        },
        done: (arrived) => {
          done(arrived);
          place.done(arrived);
        },
      };
    });
    return { done, built, spy };
  }

  /** A first sync of `changes` that don't compress away. */
  const large = (changes: number) => {
    const internals = app.get(PullService) as unknown as { snapshotBatches: () => AsyncGenerator<string[]> };
    return vi.spyOn(internals, 'snapshotBatches').mockImplementationOnce(async function* () {
      for (let i = 0; i < changes; i++) {
        const filler = randomBytes(768 * 1024).toString('base64');
        yield [JSON.stringify({ entity: 'issue', op: 'upsert', row: { filler } })];
      }
    });
  };

  it('tells the gate whether the answer went out whole', async () => {
    const { done, built, spy } = places();
    const batches = large(16);
    try {
      await pull(null).expect(200);
      await vi.waitFor(() => expect(done).toHaveBeenLastCalledWith(true));

      large(16);
      const socket = await open();
      socket.write(raw(userId));
      socket.pause();
      await vi.waitFor(() => expect(built).toHaveBeenCalledTimes(2), { timeout: 10_000 });
      socket.destroy();
      await vi.waitFor(() => expect(done).toHaveBeenLastCalledWith(false));
    } finally {
      spy.mockRestore();
      batches.mockRestore();
    }
  }, 30_000);

  it('still sends a large answer whole when the temporary file cannot be written', async () => {
    const errors = vi.spyOn(Logger.prototype, 'error');
    const { built, spy } = places();
    const batches = large(16);
    vi.stubEnv('TMPDIR', '/nonexistent/thrustq');
    const socket = await open();
    try {
      // A reader that takes nothing until the answer is built, so it has to wait somewhere.
      socket.write(raw(userId));
      socket.pause();
      await vi.waitFor(() => expect(built).toHaveBeenCalled(), { timeout: 10_000 });
      let length = 0;
      let tail = '';
      socket.setEncoding('latin1');
      socket.on('data', (chunk: string) => {
        length += chunk.length;
        tail = (tail + chunk).slice(-16);
      });
      socket.resume();
      // The last chunk of a whole answer.
      await vi.waitFor(() => expect(tail.endsWith('0\r\n\r\n')).toBe(true), { timeout: 10_000 });
      expect(length).toBeGreaterThan(16 * 1024 * 1024);
      // Said once, not once a chunk.
      expect(errors).toHaveBeenCalledOnce();
    } finally {
      socket.destroy();
      vi.unstubAllEnvs();
      spy.mockRestore();
      batches.mockRestore();
      errors.mockRestore();
    }
  }, 30_000);
});
