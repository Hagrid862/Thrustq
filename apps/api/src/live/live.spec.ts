import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type { MutationEnvelope } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createIssue, createWorkspaceMember } from '../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../test/leak.js';
import { LIVE } from './live.hub.js';

// Live updates (`GET /api/live`). Who may open a stream is in the leak suite (`rest-paths.spec.ts`).

/** One open event stream: the events read so far, and whether the server has ended it. */
interface Stream {
  readonly response: Response;
  readonly events: string[];
  ended: boolean;
  close(): void;
}

let counter = 0;
const uuid7 = () => `0193f700-0816-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Time for several looks at the change log. */
const quiet = () => sleep(LIVE.pollMs * 6);

describe.runIf(hasTestDatabase)('live updates', () => {
  const database = setupTestDatabase();
  const defaults = { ...LIVE };
  let app: INestApplication;
  let fixture: LeakFixture;
  let base: string;
  const open: Stream[] = [];

  beforeAll(async () => {
    LIVE.pollMs = 50;
    app = await startApp(database.url);
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    fixture = await createLeakFixture(database.db);
  });

  afterAll(async () => {
    for (const stream of open) stream.close();
    await app?.close();
    Object.assign(LIVE, defaults);
  });

  const ana = () => fixture.viewers.teamMember.actor.userId;
  const owner = () => fixture.viewers.owner.actor.userId;

  const connect = async (userId: string): Promise<Stream> => {
    const abort = new AbortController();
    const response = await fetch(`${base}/api/live?workspace_id=${fixture.workspace.id}`, {
      headers: { [TEST_USER_HEADER]: userId },
      signal: abort.signal,
    });
    const stream: Stream = { response, events: [], ended: false, close: () => abort.abort() };
    open.push(stream);
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let text = '';
    void (async () => {
      try {
        for (;;) {
          const { done, value } = (await reader?.read()) ?? { done: true, value: undefined };
          if (done) break;
          text += decoder.decode(value, { stream: true });
          const blocks = text.split('\n\n');
          text = blocks.pop() ?? '';
          for (const block of blocks) {
            const name = /^event: (.+)$/m.exec(block)?.[1];
            if (name) stream.events.push(name);
            else if (block.startsWith(':')) stream.events.push('comment');
          }
        }
        stream.ended = true;
      } catch {
        // Closed by the test.
      }
    })();
    await expect.poll(() => stream.events).toContain('ready');
    return stream;
  };

  const run = (userId: string, name: string, args: Record<string, unknown>) => {
    const envelope: MutationEnvelope = { mutation_id: uuid7(), name, args };
    return request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations: [envelope] })
      .expect(200);
  };
  const publicIssue = () => createIssue(database.db, { projectId: fixture.public.project.id });

  it('is an event stream that no proxy may hold back', async () => {
    const stream = await connect(ana());
    expect(stream.response.status).toBe(200);
    expect(stream.response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(stream.response.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(stream.response.headers.get('x-accel-buffering')).toBe('no');
    stream.close();
  });

  it('tells a person that their rows changed, and nobody else', async () => {
    const issue = await publicIssue();
    const other = await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id });
    const [mine, theirs] = [await connect(ana()), await connect(other.userId)];

    await run(owner(), 'issue.set_assignee', { issue_id: issue.id, assignee_id: ana() });
    await expect.poll(() => mine.events, { timeout: 5000 }).toContain('changed');
    await quiet();
    expect(theirs.events).toEqual(['ready']);
    mine.close();
    theirs.close();
  });

  it('says nothing for a change that is not one person’s own, a private one least of all', async () => {
    const other = await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id });
    const stream = await connect(other.userId);
    await run(owner(), 'issue.set_title', { issue_id: fixture.private.issue.id, title: 'Quiet' });
    await run(owner(), 'issue.set_title', { issue_id: fixture.public.issue.id, title: 'Loud' });
    await quiet();
    expect(stream.events).toEqual(['ready']);
    stream.close();
  });

  it('sends a comment line while nothing happens', async () => {
    LIVE.heartbeatMs = 50;
    try {
      const stream = await connect(ana());
      await expect.poll(() => stream.events).toContain('comment');
      stream.close();
    } finally {
      LIVE.heartbeatMs = defaults.heartbeatMs;
    }
  });

  it('ends a connection after its lifetime', async () => {
    LIVE.lifetimeMs = 200;
    try {
      const stream = await connect(ana());
      await expect.poll(() => stream.ended).toBe(true);
    } finally {
      LIVE.lifetimeMs = defaults.lifetimeMs;
    }
  });

  it('ends a person’s oldest connection for one too many', async () => {
    LIVE.perPerson = 2;
    try {
      const [first, second, third] = [await connect(ana()), await connect(ana()), await connect(ana())];
      await expect.poll(() => first.ended).toBe(true);
      expect([second.ended, third.ended]).toEqual([false, false]);
      second.close();
      third.close();
    } finally {
      LIVE.perPerson = defaults.perPerson;
    }
  });

  it('ends every connection when the server stops', async () => {
    const stream = await connect(ana());
    await app.close();
    await expect.poll(() => stream.ended).toBe(true);
  });
});
