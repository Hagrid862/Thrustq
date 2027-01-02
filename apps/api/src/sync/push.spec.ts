import { DrizzleQueryError } from 'drizzle-orm';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  type MutationEnvelope,
  type MutationResultEntry,
  pushResponseSchema,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
} from '@thrustq/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp, DEFAULT_JSON_LIMIT, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { activityEvent, change, clientMutationResult, issue, project, workspaceMember } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createIssue, createWorkspaceMember } from '../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../test/leak.js';
import { mutationHandlers, notImplementedMutations } from './handlers/index.js';
import type { MutationContext } from './mutation.js';

// UUID v7 made from a counter, so every test gets fresh client and mutation IDs.
let counter = 0;
const uuid7 = () => {
  const hex = (++counter).toString(16).padStart(12, '0');
  return `0193f000-0000-7000-8000-${hex}`;
};

const PATH = '/api/sync/push';

describe.runIf(hasTestDatabase)('POST /api/sync/push', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
  });

  afterAll(() => app?.close());
  afterEach(() => vi.restoreAllMocks());

  const viewers = () => fixture.viewers;
  const publicIssue = () => fixture.public.issue;
  const privateIssue = () => fixture.private.issue;

  const setTitle = (issueId: string, title: string, mutationId = uuid7()): MutationEnvelope => ({
    mutation_id: mutationId,
    name: 'issue.set_title',
    args: { issue_id: issueId, title },
  });

  const body = (mutations: MutationEnvelope[], overrides: Record<string, unknown> = {}) => ({
    protocol_version: SYNC_PROTOCOL_VERSION,
    workspace_id: fixture.workspace.id,
    client_id: uuid7(),
    mutations,
    ...overrides,
  });

  const send = (userId: string | null, payload: unknown) => {
    const call = request(app.getHttpServer()).post(PATH);
    if (userId) call.set(TEST_USER_HEADER, userId);
    return call.send(payload as object);
  };

  /** A push that must answer `results`; returns them. */
  const push = async (userId: string, payload: unknown): Promise<MutationResultEntry[]> => {
    const response = await send(userId, payload).expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error(`expected results, got ${parsed.type}`);
    return parsed.results;
  };

  const titleOf = async (issueId: string) =>
    (await database.db.select({ title: issue.title }).from(issue).where(eq(issue.id, issueId)))[0]?.title;

  const titleEvents = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'title_changed')));

  const stored = (clientId: string) =>
    database.db.select().from(clientMutationResult).where(eq(clientMutationResult.clientId, clientId));

  const expectError = async (response: request.Response, status: number, code: string) => {
    expect(response.status).toBe(status);
    expect(apiErrorSchema.parse(response.body).code).toBe(code);
  };

  /**
   * Waits until `count` sessions of this database wait for a lock. Asked on a pool connection outside a transaction:
   * inside one, `pg_stat_activity` keeps the snapshot of its first read.
   */
  const waitForLockWaiters = (count: number) =>
    vi.waitFor(
      async () => {
        const { rows } = await database.db.execute<{ waiting: number }>(
          sql`select count(*)::int as waiting from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`,
        );
        expect(rows[0]?.waiting, 'sessions waiting for a lock').toBe(count);
      },
      { timeout: 10_000 },
    );

  it('is in the OpenAPI contract with the named sync messages', () => {
    const operation = openApiDocument(app).paths[PATH]?.post;
    expect(operation?.requestBody).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/SyncPushRequest' } } },
    });
    expect(operation?.responses['200']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/SyncPushResponse' } } },
    });
  });

  describe('every request', () => {
    it('answers 401 without a signed-in person', async () => {
      await expectError(await send(null, body([setTitle(publicIssue().id, 'x')])), 401, 'unauthorized');
      await expectError(await send('not-a-uuid', body([setTitle(publicIssue().id, 'x')])), 401, 'unauthorized');
    });

    it('answers 400 when protocol_version is missing or not an integer', async () => {
      const { teamMember } = viewers();
      const { protocol_version: _, ...withoutVersion } = body([setTitle(publicIssue().id, 'x')]);
      await expectError(await send(teamMember.actor.userId, withoutVersion), 400, 'validation_failed');
      for (const version of ['1', 1.5, null]) {
        const response = await send(teamMember.actor.userId, body([], { protocol_version: version }));
        await expectError(response, 400, 'validation_failed');
      }
      await expectError(await send(teamMember.actor.userId, [1, 2]), 400, 'validation_failed');
    });

    it('answers upgrade_required to an older version, before checking the rest of the body', async () => {
      const response = await send(viewers().teamMember.actor.userId, { protocol_version: 0, anything: ['old'] });
      expect(response.status).toBe(200);
      expect(pushResponseSchema.parse(response.body)).toEqual({ type: 'upgrade_required', min_protocol_version: 1 });
    });

    it('answers 503 to a newer version, before checking the rest of the body', async () => {
      const response = await send(viewers().teamMember.actor.userId, { protocol_version: 2, anything: ['new'] });
      await expectError(response, 503, 'service_unavailable');
    });

    it('answers 400 validation_failed when the body does not match the request schema', async () => {
      const userId = viewers().teamMember.actor.userId;
      const mutation = setTitle(publicIssue().id, 'x');
      const tooMany = Array.from({ length: SYNC_LIMITS.mutationsPerPush + 1 }, () => setTitle(publicIssue().id, 'x'));
      const invalid = [
        body([]),
        body(tooMany),
        body([mutation], { extra: true }),
        body([mutation], { client_id: randomUUID() }), // v4, not v7
        body([{ ...mutation, mutation_id: 'nope' }]),
        body([mutation], { mutations: [{ ...mutation, args: 'nope' }] }),
        body([{ ...mutation, name: '' }]),
      ];
      for (const payload of invalid) {
        const response = await send(userId, payload);
        await expectError(response, 400, 'validation_failed');
        expect(apiErrorSchema.parse(response.body).issues?.length).toBeGreaterThan(0);
      }
      expect(await titleOf(publicIssue().id)).not.toBe('x');
    });

    // The web relies on both (sync-protocol.md, A refused change): it sends changes one at a time to name the one.
    it('points every issue of a bad mutation into its entry, and runs nothing of that request', async () => {
      const userId = viewers().teamMember.actor.userId;
      const good = setTitle(publicIssue().id, 'x');
      const response = await send(userId, body([good, { ...setTitle(publicIssue().id, 'y'), name: '' }]));
      await expectError(response, 400, 'validation_failed');
      expect(apiErrorSchema.parse(response.body).issues?.map((issue) => issue.path.slice(0, 2))).toEqual([
        ['mutations', 1],
      ]);
      expect(await titleOf(publicIssue().id)).not.toBe('x');
    });

    it('takes a body up to 4 MB and answers 400 bad_request above it', async () => {
      const userId = viewers().teamMember.actor.userId;
      const big = (size: number) =>
        body([{ mutation_id: uuid7(), name: 'nothing.here', args: { pad: 'a'.repeat(size) } }]);
      const [result] = await push(userId, big(3_000_000));
      expect(result).toMatchObject({ status: 'rejected', code: 'unknown_mutation' });
      // The answer comes from Content-Length, before the body is read. On a `Connection: close` request (supertest's
      // default) the server then closes the socket while the body is still being sent, and the sender gets EPIPE
      // instead of the answer. A browser keeps the connection, and the server reads the rest to nowhere.
      const tooLarge = await send(userId, big(SYNC_LIMITS.requestBytes)).set('Connection', 'keep-alive');
      await expectError(tooLarge, 400, 'bad_request');
    });

    it('reads the body only of a request that is signed in', async () => {
      const broken = () =>
        request(app.getHttpServer()).post(PATH).set('Content-Type', 'application/json').send('{"mutations":');
      await expectError(await broken(), 401, 'unauthorized');
      const userId = viewers().teamMember.actor.userId;
      await expectError(await broken().set(TEST_USER_HEADER, userId), 400, 'bad_request');
    });

    it('keeps the 4 MB limit to the sync routes: every other route takes the default 100 kB', async () => {
      const post = (path: string, size: number) =>
        request(app.getHttpServer())
          .post(path)
          .send({ pad: 'a'.repeat(size) });
      // A route before sign-in: the body is refused before anything reads it.
      await expectError(await post('/api/auth/sign-in', DEFAULT_JSON_LIMIT), 400, 'bad_request');
      await expectError(await post('/api/no-such-route', DEFAULT_JSON_LIMIT), 400, 'bad_request');
      // Under the default limit the body is parsed and the route answers as usual.
      await expectError(await post('/api/no-such-route', 1_000), 404, 'not_found');
      // The same size is fine on a sync route (it gets as far as the sign-in check).
      await expectError(await post(PATH, DEFAULT_JSON_LIMIT), 401, 'unauthorized');
      // Express routes without case, so the limit does too.
      await expectError(await post(PATH.toUpperCase(), DEFAULT_JSON_LIMIT), 401, 'unauthorized');
    });

    it('answers 404 to someone who is not a current member of the workspace, as for a missing one', async () => {
      const { removedMember, outsider } = viewers();
      const payload = body([setTitle(publicIssue().id, 'Not by them')]);
      await expectError(await send(removedMember.actor.userId, payload), 404, 'not_found');
      await expectError(await send(outsider.actor.userId, payload), 404, 'not_found');
      const missing = { ...payload, workspace_id: '0193f000-0000-7000-8000-ffffffffffff' };
      await expectError(await send(outsider.actor.userId, missing), 404, 'not_found');
      expect(await titleOf(publicIssue().id)).not.toBe('Not by them');
    });
  });

  describe('a mutation', () => {
    it('applies once: the row, its Activity, its changes and the stored result in one transaction', async () => {
      const { teamMember } = viewers();
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Before' });
      const payload = body([setTitle(target.id, '  After  ')]);
      const [result] = await push(teamMember.actor.userId, payload);

      expect(result).toEqual({ mutation_id: payload.mutations[0]?.mutation_id, status: 'applied', result: {} });
      expect(await titleOf(target.id)).toBe('After');
      const events = await titleEvents(target.id);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ actorId: teamMember.actor.userId, data: { from: 'Before', to: 'After' } });
      const changes = await database.db
        .select()
        .from(change)
        .where(inArray(change.entityId, [target.id, events[0]?.id ?? '']));
      expect(changes.map((row) => [row.entity, row.op]).sort()).toEqual([
        ['activity_event', 'upsert'],
        ['issue', 'upsert'],
      ]);
      expect(await stored(payload.client_id)).toEqual([
        expect.objectContaining({
          userId: teamMember.actor.userId,
          name: 'issue.set_title',
          outcome: 'applied',
          result: { result: {} },
        }),
      ]);
    });

    it('applies a replayed push nothing twice and answers the stored results', async () => {
      const { teamMember, owner } = viewers();
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Start' });
      const payload = body([
        setTitle(target.id, 'First'),
        setTitle(privateIssue().id, 'Hidden'),
        { mutation_id: uuid7(), name: 'issue.set_title', args: { issue_id: target.id, title: '   ' } },
      ]);
      const first = await push(teamMember.actor.userId, payload);
      expect(first.map((result) => result.status)).toEqual(['applied', 'rejected', 'rejected']);

      // Someone else changes the title meanwhile: a replay must not set it back.
      await push(owner.actor.userId, body([setTitle(target.id, 'Second')]));
      const again = await push(teamMember.actor.userId, payload);

      expect(again).toEqual(first);
      expect(await titleOf(target.id)).toBe('Second');
      expect(await titleEvents(target.id)).toHaveLength(2);
      expect(await stored(payload.client_id)).toHaveLength(3);
    });

    it('gives a duplicate mutation_id in one push the result of its first occurrence', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id });
      const mutation = setTitle(target.id, 'Once');
      const results = await push(viewers().teamMember.actor.userId, body([mutation, mutation]));
      expect(results).toEqual([results[0], results[0]]);
      expect(results[0]?.status).toBe('applied');
      expect(await titleEvents(target.id)).toHaveLength(1);
    });

    it('applies two identical pushes racing on separate connections once', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Raced' });
      const payload = body([setTitle(target.id, 'Raced and won')]);
      const userId = viewers().teamMember.actor.userId;

      // Hold the issue's row lock, so both pushes are in flight together before either can apply.
      const blocker = new pg.Client({ connectionString: database.url });
      await blocker.connect();
      try {
        await blocker.query('begin');
        await blocker.query('select id from issue where id = $1 for update', [target.id]);
        const racing = [push(userId, payload), push(userId, payload)];
        // One push waits for the row, the other for the first push's (client_id, mutation_id).
        await waitForLockWaiters(2);
        await blocker.query('commit');
        const [a, b] = await Promise.all(racing);
        expect(a).toEqual(b);
        expect(a?.[0]?.status).toBe('applied');
      } finally {
        await blocker.end();
      }
      expect(await titleEvents(target.id)).toHaveLength(1);
      expect(await stored(payload.client_id)).toHaveLength(1);
    }, 20_000);

    it('refuses the whole push with 409 when the client has results stored for another person', async () => {
      const { teamMember, owner } = viewers();
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Mine' });
      const payload = body([setTitle(target.id, 'By the first person')]);
      await push(teamMember.actor.userId, payload);

      const retry = await send(owner.actor.userId, payload);
      await expectError(retry, 409, 'conflict');
      const fresh = await send(owner.actor.userId, { ...payload, mutations: [setTitle(target.id, 'By someone else')] });
      await expectError(fresh, 409, 'conflict');
      expect(await titleOf(target.id)).toBe('By the first person');
      expect(await stored(payload.client_id)).toHaveLength(1);
    });

    it('rejects a mutation by someone who cannot see the issue with not_found, like a missing one', async () => {
      const { teamMember, nonMember } = viewers();
      const results = [
        ...(await push(teamMember.actor.userId, body([setTitle(privateIssue().id, 'Hidden')]))),
        ...(await push(nonMember.actor.userId, body([setTitle(publicIssue().id, 'Hidden')]))),
        ...(await push(teamMember.actor.userId, body([setTitle('0193f000-0000-7000-8000-00000000dead', 'Gone')]))),
      ];
      for (const result of results) {
        expect(result).toMatchObject({ status: 'rejected', code: 'not_found', message: 'Not found' });
        expect(result).not.toHaveProperty('details');
      }
      expect(await titleOf(privateIssue().id)).not.toBe('Hidden');
      expect(await titleOf(publicIssue().id)).not.toBe('Hidden');
    });

    it('rejects an issue in an archived project with archived, and writes nothing', async () => {
      const archived = await createIssue(database.db, { projectId: (await archivedProject()).id, title: 'Frozen' });
      const [result] = await push(viewers().owner.actor.userId, body([setTitle(archived.id, 'Thawed')]));
      expect(result).toMatchObject({ status: 'rejected', code: 'archived' });
      expect(await titleOf(archived.id)).toBe('Frozen');
      expect(await titleEvents(archived.id)).toHaveLength(0);
    });

    async function archivedProject() {
      const [row] = await database.db
        .insert(project)
        .values({
          workspaceId: fixture.workspace.id,
          teamId: fixture.team.id,
          name: 'Archived',
          prefix: 'QARCH',
          access: 'public',
          archivedAt: new Date(),
        })
        .returning();
      if (!row) throw new Error('no project');
      return row;
    }

    it('rejects an unknown name with unknown_mutation, and a name without a handler yet the same way', async () => {
      const userId = viewers().owner.actor.userId;
      // Whichever registered mutation has no handler yet; none once every one is implemented, then only the first case runs.
      const pending = (notImplementedMutations as readonly string[])[0];
      const results = await push(
        userId,
        body([
          { mutation_id: uuid7(), name: 'issue.set_status_v9', args: { issue_id: publicIssue().id, status: 'done' } },
          ...(pending ? [{ mutation_id: uuid7(), name: pending, args: { issue_id: uuid7() } }] : []),
        ]),
      );
      expect(results).toEqual([
        expect.objectContaining({
          status: 'rejected',
          code: 'unknown_mutation',
          message: 'Unknown mutation issue.set_status_v9',
        }),
        ...(pending
          ? [
              expect.objectContaining({
                status: 'rejected',
                code: 'unknown_mutation',
                message: `Unknown mutation ${pending}`,
              }),
            ]
          : []),
      ]);
    });

    it('rejects invalid arguments with validation_failed and the issues, and goes on with the batch', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id });
      const results = await push(
        viewers().teamMember.actor.userId,
        body([
          { mutation_id: uuid7(), name: 'issue.set_title', args: { issue_id: target.id, title: '   ' } },
          { mutation_id: uuid7(), name: 'issue.set_title', args: { issue_id: target.id, title: 'Ok', extra: 1 } },
          { mutation_id: uuid7(), name: 'issue.set_title', args: { issue_id: 'nope', title: 'Ok' } },
          setTitle(target.id, 'Valid'),
        ]),
      );
      expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected', 'rejected', 'applied']);
      const paths = results.slice(0, 3).map((result) => {
        expect(result).toMatchObject({ code: 'validation_failed', message: 'The arguments are not valid' });
        return result.status === 'rejected' ? result.details?.issues?.map((issue) => issue.path) : undefined;
      });
      expect(paths).toEqual([[['title']], [[]], [['issue_id']]]);
      expect(await titleOf(target.id)).toBe('Valid');
    });

    it('answers the rejection examples of the spec that need no rows exactly as the spec shows them', async () => {
      // sync-protocol.md, "Rejection codes": the examples name rows of the spec's cast, which don't exist here. A
      // missing row answers the same as an invisible one, so `not_found` holds; `unknown_mutation` and
      // `validation_failed` touch no data. The other codes need their rows (and most their handlers): the vectors and
      // the handler tests cover the ones implemented.
      const spec = readFileSync(new URL('../../../../docs/architecture/sync-protocol.md', import.meta.url), 'utf8');
      const examples = [...spec.matchAll(/```json\n([\s\S]*?)```/g)]
        .map((match) => JSON.parse(match[1] ?? '') as Record<string, unknown>)
        .filter((example) => 'mutation' in example && 'result' in example) as {
        mutation: MutationEnvelope;
        result: MutationResultEntry;
      }[];
      const runnable = examples.filter(
        ({ result }) =>
          result.status === 'rejected' && ['unknown_mutation', 'validation_failed', 'not_found'].includes(result.code),
      );
      expect(runnable.map(({ result }) => result.status === 'rejected' && result.code)).toEqual([
        'unknown_mutation',
        'validation_failed',
        'not_found',
      ]);
      const withoutMessages = (result: MutationResultEntry | undefined) =>
        JSON.parse(
          JSON.stringify(result, (key, value) =>
            key === 'message' ? undefined : key === 'issues' ? value.map((i: { path: unknown }) => i.path) : value,
          ),
        );
      for (const { mutation, result } of runnable) {
        const [answer] = await push(viewers().owner.actor.userId, body([mutation]));
        expect(withoutMessages(answer), mutation.name).toEqual(withoutMessages(result));
        if (result.status === 'rejected' && result.code !== 'validation_failed') {
          expect(answer).toMatchObject({ message: result.message });
        }
      }
    });

    it('answers a no-op applied and writes no Activity and no change', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Same' });
      const payload = body([setTitle(target.id, 'Same')]);
      const [result] = await push(viewers().teamMember.actor.userId, payload);
      expect(result).toMatchObject({ status: 'applied', result: {} });
      expect(await titleEvents(target.id)).toHaveLength(0);
      expect(await database.db.select().from(change).where(eq(change.entityId, target.id))).toHaveLength(0);
      expect(await stored(payload.client_id)).toHaveLength(1);
    });

    it('re-checks membership in each mutation: removed during the batch, the rest is not_found', async () => {
      const member = await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id, role: 'owner' });
      const first = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'One' });
      const second = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Two' });

      const blocker = new pg.Client({ connectionString: database.url });
      await blocker.connect();
      try {
        await blocker.query('begin');
        await blocker.query('select id from issue where id = $1 for update', [first.id]);
        const pushing = push(member.userId, body([setTitle(first.id, 'One!'), setTitle(second.id, 'Two!')]));
        await waitForLockWaiters(1);
        // Removed by someone else while the first mutation runs.
        await database.db
          .update(workspaceMember)
          .set({ removedAt: new Date() })
          .where(eq(workspaceMember.userId, member.userId));
        await blocker.query('commit');
        const results = await pushing;
        expect(results.map((result) => result.status === 'rejected' && result.code)).toEqual([
          'not_found',
          'not_found',
        ]);
      } finally {
        await blocker.end();
      }
      expect(await titleOf(first.id)).toBe('One');
      expect(await titleOf(second.id)).toBe('Two');
    }, 20_000);

    it('logs no parameter of a failed query: the text of an issue stays out of the log', async () => {
      const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Steady' });
      vi.spyOn(mutationHandlers, 'issue.set_title').mockImplementation(async () => {
        throw new DrizzleQueryError('update "issue" set "title" = $1', ['Secret customer text'], new Error('deadlock'));
      });
      const results = await push(
        viewers().teamMember.actor.userId,
        body([setTitle(target.id, 'Secret customer text')]),
      );
      expect(results).toEqual([expect.objectContaining({ status: 'error' })]);
      expect(logged).toHaveBeenCalled();
      expect(JSON.stringify(logged.mock.calls)).not.toContain('Secret customer text');
    });

    it('stops the batch at an unexpected failure: an error result, rolled back and not stored', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Steady' });
      const other = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Other' });
      const original = mutationHandlers['issue.set_title'];
      let failed = false;
      // Writes, then fails: as a lost connection or a bug would after the first statements.
      vi.spyOn(mutationHandlers, 'issue.set_title').mockImplementation(async (args, context) => {
        const result = await original(args, context);
        if (args.title === 'Broken' && !failed) {
          failed = true;
          throw new Error('The connection was lost');
        }
        return result;
      });
      const payload = body([setTitle(other.id, 'Other!'), setTitle(target.id, 'Broken'), setTitle(other.id, 'Later')]);
      const userId = viewers().teamMember.actor.userId;

      const results = await push(userId, payload);
      expect(results).toEqual([
        expect.objectContaining({ status: 'applied' }),
        {
          mutation_id: payload.mutations[1]?.mutation_id,
          status: 'error',
          code: 'internal_error',
          message: 'Something went wrong',
        },
      ]);
      expect(await titleOf(target.id)).toBe('Steady');
      expect(await titleEvents(target.id)).toHaveLength(0);
      expect(await titleOf(other.id)).toBe('Other!');
      expect((await stored(payload.client_id)).map((row) => row.mutationId)).toEqual([
        payload.mutations[0]?.mutation_id,
      ]);

      // Sent again, the failed one and the ones after it run.
      const again = await push(userId, payload);
      expect(again.map((result) => result.status)).toEqual(['applied', 'applied', 'applied']);
      expect(again[0]).toEqual(results[0]);
      expect(await titleOf(target.id)).toBe('Broken');
      expect(await titleOf(other.id)).toBe('Later');
    });
  });

  describe('batch semantics', () => {
    it('rejects a create and the edit that depends on it, and still applies an unrelated mutation', async () => {
      const unrelated = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Unrelated' });
      const createdId = uuid7();
      const payload = body([
        // Rejected: into a project the person can't see. (Without an `issue.create` handler yet it is rejected as
        // `unknown_mutation`; with one, `not_found`. Either way it is rejected and its issue never exists.)
        {
          mutation_id: uuid7(),
          name: 'issue.create',
          args: { id: createdId, project_id: fixture.private.project.id, title: 'Never created' },
        },
        // Depends on it: the issue doesn't exist, so it fails on its own with not_found (sync-protocol.md, "The
        // server does not track dependencies").
        setTitle(createdId, 'Edited'),
        { mutation_id: uuid7(), name: 'issue.set_status', args: { issue_id: createdId, status: 'done' } },
        // Unrelated: applied as usual.
        setTitle(unrelated.id, 'Unrelated, edited'),
      ]);
      const userId = viewers().teamMember.actor.userId;

      const results = await push(userId, payload);
      expect(results.map((result) => result.mutation_id)).toEqual(payload.mutations.map((m) => m.mutation_id));
      expect(results[0]).toMatchObject({ status: 'rejected' });
      expect(['unknown_mutation', 'not_found']).toContain(results[0]?.status === 'rejected' && results[0].code);
      expect(results.slice(1, 3)).toEqual([
        expect.objectContaining({ status: 'rejected', code: 'not_found', message: 'Not found' }),
        expect.objectContaining({ status: 'rejected', code: 'not_found', message: 'Not found' }),
      ]);
      expect(results[3]).toMatchObject({ status: 'applied', result: {} });
      expect(await titleOf(unrelated.id)).toBe('Unrelated, edited');
      expect(await database.db.select().from(issue).where(eq(issue.id, createdId))).toEqual([]);
      expect(await database.db.select().from(change).where(eq(change.entityId, createdId))).toEqual([]);
      // Every result is stored, so a replay answers the same.
      expect(await stored(payload.client_id)).toHaveLength(4);
      expect(await push(userId, payload)).toEqual(results);
    });

    it('rejects the mutations after a rejected move that they depend on, and applies the rest', async () => {
      const moving = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Stays' });
      const other = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Other' });
      const userId = viewers().teamMember.actor.userId;
      const results = await push(
        userId,
        body([
          // The person can't see the target: not_found, and the issue stays in the public project.
          {
            mutation_id: uuid7(),
            name: 'issue.move',
            args: { issue_id: moving.id, project_id: fixture.private.project.id },
          },
          setTitle(other.id, 'Other, edited'),
          setTitle(moving.id, 'Still visible, so applied'),
        ]),
      );
      expect(results.map((result) => (result.status === 'rejected' ? result.code : result.status))).toEqual([
        'not_found',
        'applied',
        'applied',
      ]);
      expect((await database.db.select().from(issue).where(eq(issue.id, moving.id)))[0]?.projectId).toBe(
        fixture.public.project.id,
      );
    });

    it('requires current membership for every mutation, also one that names no row', async () => {
      // `workspace_member.remove`, `assignment.mark_seen` and `assignment.mark_all_seen` have no handlers yet: stand-ins
      // registered for this test show that the framework checks membership before any handler runs. The first
      // removes the person themself, as their own `workspace_member.remove` would.
      const member = await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id, role: 'owner' });
      // `assignment.mark_seen` names an issue, but its stand-in never looks at it.
      const markSeen = () => ({ issue_id: uuid7() });
      const registry = mutationHandlers as Record<string, unknown>;
      const workspaceWide = vi.fn(async () => ({}));
      registry['workspace_member.remove'] = async (args: { user_id: string }, context: MutationContext) => {
        await context.tx
          .update(workspaceMember)
          .set({ removedAt: new Date() })
          .where(
            and(eq(workspaceMember.workspaceId, context.actor.workspaceId), eq(workspaceMember.userId, args.user_id)),
          );
        return {};
      };
      registry['assignment.mark_seen'] = workspaceWide;
      registry['assignment.mark_all_seen'] = workspaceWide;
      try {
        const results = await push(
          member.userId,
          body([
            { mutation_id: uuid7(), name: 'assignment.mark_seen', args: markSeen() },
            { mutation_id: uuid7(), name: 'workspace_member.remove', args: { user_id: member.userId } },
            { mutation_id: uuid7(), name: 'assignment.mark_seen', args: markSeen() },
            { mutation_id: uuid7(), name: 'assignment.mark_all_seen', args: {} },
          ]),
        );
        expect(results.map((result) => (result.status === 'rejected' ? result.code : result.status))).toEqual([
          'applied',
          'applied',
          'not_found',
          'not_found',
        ]);
        // Only the mutation before the removal reached its handler.
        expect(workspaceWide).toHaveBeenCalledTimes(1);
      } finally {
        delete registry['workspace_member.remove'];
        delete registry['assignment.mark_seen'];
        delete registry['assignment.mark_all_seen'];
      }
    });

    it('runs a mutation sent again after an error for the first time: its answer is the one stored', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Before' });
      const original = mutationHandlers['issue.set_title'];
      let failures = 1;
      vi.spyOn(mutationHandlers, 'issue.set_title').mockImplementation(async (args, context) => {
        if (failures-- > 0) throw new Error('The connection was lost');
        return original(args, context);
      });
      const payload = body([setTitle(target.id, 'After')]);
      const userId = viewers().owner.actor.userId;

      expect(await push(userId, payload)).toEqual([expect.objectContaining({ status: 'error' })]);
      expect(await stored(payload.client_id)).toEqual([]);
      // Meanwhile the project is archived. The retry is not a replay: nothing was stored, so it runs now, against
      // the data as it is now (sync-protocol.md, "Batch semantics").
      await database.db
        .update(project)
        .set({ archivedAt: new Date() })
        .where(eq(project.id, fixture.public.project.id));
      try {
        const retried = await push(userId, payload);
        expect(retried).toEqual([expect.objectContaining({ status: 'rejected', code: 'archived' })]);
        // From here on it is final: replays answer the stored result, even after the project is unarchived.
        await database.db.update(project).set({ archivedAt: null }).where(eq(project.id, fixture.public.project.id));
        expect(await push(userId, payload)).toEqual(retried);
        expect(await titleOf(target.id)).toBe('Before');
      } finally {
        await database.db.update(project).set({ archivedAt: null }).where(eq(project.id, fixture.public.project.id));
      }
    });
  });
});
