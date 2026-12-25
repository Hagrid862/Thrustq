import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  checkSyncVector,
  pullResponseSchema,
  SYNC_USER_HEADER,
  type SyncEntity,
  type SyncVector,
  type SyncVectorStep,
  syncVectorSchema,
} from '@thrustq/shared';
import { and, eq, inArray, type SQL } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CLOCK } from '../common/clock.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createPinnedClock } from '../test/fixed-clock.js';
import { column, emptyDatabase, seedVector, tableOf, toWire } from '../test/vector-seed.js';

// The shared vectors (packages/shared/sync-vectors/README.md) against the real endpoints. The server runner:
// - seeds each vector into an empty database,
// - sends every `push` step as its actor and compares the answer,
// - sends every `pull` step as its actor and compares the answer as the README says,
// - checks every `expect_server` step against the tables,
// - skips `act` and `expect_client` (client steps).

const vectorsDirectory = dirname(createRequire(import.meta.url).resolve('@thrustq/shared/sync-vectors/README.md'));
const vectors: SyncVector[] = readdirSync(vectorsDirectory)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => syncVectorSchema.parse(JSON.parse(readFileSync(join(vectorsDirectory, file), 'utf8'))));

/**
 * A response as the README compares it ("Comparing responses"): without `message` and `requestId`, and of
 * `details.issues` only the paths.
 */
function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'message' && key !== 'requestId')
      .map(([key, item]) => {
        if (key === 'issues' && Array.isArray(item)) return [key, item.map((issue) => ({ path: issue.path }))];
        return [key, comparable(item)];
      }),
  );
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Timestamps in the seed compare exactly; any other expected timestamp matches one the server wrote. */
function seedTimestamps(vector: SyncVector): Set<string> {
  const found = new Set<string>();
  const walk = (value: unknown) => {
    if (typeof value === 'string' && TIMESTAMP.test(value)) found.add(value);
    else if (value && typeof value === 'object') for (const item of Object.values(value)) walk(item);
  };
  walk(vector.seed);
  return found;
}

/** What a vector's run has bound so far (README, "Comparing responses"). */
interface Bindings {
  /** Cursor names to the cursors the server answered. */
  readonly cursors: Map<string, string>;
  /** Server values to the IDs the server made. */
  readonly values: Map<string, string>;
}

interface CompareContext {
  readonly timestamps: Set<string>;
  readonly serverValues: Set<string>;
  readonly bound: Bindings;
}

/**
 * Whether `actual` matches `expected` (README, "Comparing responses"): a server value matches the ID it is bound to, or
 * any ID not bound to another one (the new bindings go to `tentative`); a timestamp not in the seed matches any.
 */
function matches(expected: unknown, actual: unknown, context: CompareContext, tentative: Map<string, string>): boolean {
  if (typeof expected === 'string' && context.serverValues.has(expected)) {
    if (typeof actual !== 'string') return false;
    const bound = context.bound.values.get(expected) ?? tentative.get(expected);
    if (bound !== undefined) return bound === actual;
    const taken = [...context.bound.values.values(), ...tentative.values()].includes(actual);
    if (taken) return false;
    tentative.set(expected, actual);
    return true;
  }
  if (typeof expected === 'string' && TIMESTAMP.test(expected) && !context.timestamps.has(expected)) {
    return typeof actual === 'string' && TIMESTAMP.test(actual);
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matches(item, actual[index], context, tentative))
    );
  }
  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return false;
    const keys = Object.keys(expected);
    return (
      keys.length === Object.keys(actual).length &&
      keys.every((key) =>
        matches(
          (expected as Record<string, unknown>)[key],
          (actual as Record<string, unknown>)[key],
          context,
          tentative,
        ),
      )
    );
  }
  return expected === actual;
}

/** `changes` compare as sets: each expected change matches a different actual one, and there are no others. */
function matchChanges(expected: readonly unknown[], actual: readonly unknown[], context: CompareContext, at: string) {
  const left = [...actual];
  // Changes whose ID is known first, so a server value binds only among the rest.
  const known = (change: unknown) => (!context.serverValues.has((change as { id: string }).id) ? 0 : 1);
  for (const change of [...expected].sort((a, b) => known(a) - known(b))) {
    const index = left.findIndex((candidate) => {
      const tentative = new Map<string, string>();
      if (!matches(change, candidate, context, tentative)) return false;
      for (const [name, id] of tentative) context.bound.values.set(name, id);
      return true;
    });
    expect(
      index,
      `${at}: no change in the answer matches ${JSON.stringify(change)}\nanswer: ${JSON.stringify(actual)}`,
    ).not.toBe(-1);
    left.splice(index, 1);
  }
  expect(left, `${at}: changes the vector does not expect`).toEqual([]);
}

describe.runIf(hasTestDatabase)('the vectors against POST /api/sync/push and /api/sync/pull', () => {
  const database = setupTestDatabase();
  const clock = createPinnedClock();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  /** The pull steps that ran. */
  const ranPulls: string[] = [];

  it('has vectors to run, each consistent', () => {
    expect(vectors.length).toBeGreaterThan(0);
    for (const vector of vectors) expect(checkSyncVector(vector), vector.name).toEqual([]);
  });

  it.each(vectors.map((vector) => [vector.name, vector] as const))('%s', async (_name, vector) => {
    await emptyDatabase(database.db);
    await seedVector(database.db, vector);
    // A vector whose answers depend on the date names the day (`today`); the others run on the real one.
    clock.pin(vector.today);
    const timestamps = seedTimestamps(vector);
    const serverValues = new Set(vector.server_values ?? []);
    const bound: Bindings = { cursors: new Map(), values: new Map() };

    for (const [index, step] of vector.steps.entries()) {
      const at = `${vector.name}, step ${index} (${step.do})${step.note ? `: ${step.note}` : ''}`;
      if (step.do === 'push') await runPush(vector, step, at);
      if (step.do === 'pull') await runPull(vector, step, at, { timestamps, serverValues, bound });
      if (step.do === 'expect_server') await runExpectServer(step, at, timestamps, serverValues);
    }
  });

  it('ran every pull step of every vector', () => {
    const pulls = vectors.flatMap((vector) => vector.steps.filter((step) => step.do === 'pull'));
    expect(ranPulls).toHaveLength(pulls.length);
  });

  /** Binds a cursor name to the cursor the server answered, or checks it against an earlier binding. */
  function bindCursor(bound: Bindings, name: string, actual: string, at: string) {
    const earlier = bound.cursors.get(name);
    if (earlier === undefined) bound.cursors.set(name, actual);
    else expect(actual, `${at}: cursor "${name}"`).toBe(earlier);
  }

  async function runPull(
    vector: SyncVector,
    step: Extract<SyncVectorStep, { do: 'pull' }>,
    at: string,
    context: CompareContext,
  ) {
    const actor = vector.actors[step.actor];
    if (!actor) throw new Error(`${at}: unknown actor`);
    const expected = step.response;
    const body = expected.body as Record<string, unknown>;
    ranPulls.push(at);
    const cursor = step.request.cursor === null ? null : context.bound.cursors.get(step.request.cursor);
    if (cursor === undefined) throw new Error(`${at}: cursor "${step.request.cursor}" was never answered`);
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, actor.user_id)
      .set(SYNC_USER_HEADER, actor.user_id)
      .send({ ...step.request, cursor });
    expect(response.status, at).toBe(expected.status);
    if (expected.status !== 200) {
      apiErrorSchema.parse(response.body);
      expect(comparable(response.body), at).toEqual(comparable(expected.body));
      return;
    }
    const actual = pullResponseSchema.parse(response.body);
    expect(actual.type, at).toBe(body.type);
    if (actual.type !== 'changes' || body.type !== 'changes') {
      expect(actual, at).toEqual(body);
      return;
    }
    const wanted = pullResponseSchema.parse(body);
    if (wanted.type !== 'changes') throw new Error('unreachable');
    bindCursor(context.bound, wanted.cursor, actual.cursor, at);
    for (const key of ['purge', 'bootstrap'] as const) {
      const sets = (value: typeof actual.purge) => ({
        teams: [...value.teams].sort(),
        projects: [...value.projects].sort(),
      });
      expect(sets(actual[key]), `${at}: ${key}`).toEqual(sets(wanted[key]));
    }
    expect(actual.bootstrap.workspace, `${at}: bootstrap.workspace`).toBe(wanted.bootstrap.workspace);
    matchChanges(wanted.changes, actual.changes, context, at);
  }

  async function runPush(vector: SyncVector, step: Extract<SyncVectorStep, { do: 'push' }>, at: string) {
    const actor = vector.actors[step.actor];
    if (!actor) throw new Error(`${at}: unknown actor`);
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, actor.user_id)
      .set(SYNC_USER_HEADER, actor.user_id)
      .send(step.request);
    expect(response.status, at).toBe(step.response.status);
    if (step.response.status !== 200) apiErrorSchema.parse(response.body);
    expect(comparable(response.body), at).toEqual(comparable(step.response.body));
  }

  async function runExpectServer(
    step: Extract<SyncVectorStep, { do: 'expect_server' }>,
    at: string,
    timestamps: Set<string>,
    serverValues: Set<string>,
  ) {
    for (const [entity, rows] of Object.entries(step.rows ?? {}) as [SyncEntity, Record<string, unknown>[]][]) {
      const table = tableOf(entity);
      for (const expected of rows) {
        const id = expected.id as string;
        if (serverValues.has(id)) throw new Error(`${at}: rows named by a server value are not supported yet`);
        const [found] = await database.db
          .select()
          .from(table)
          .where(eq(column(entity, 'id'), id));
        expect(found, `${at}: ${entity} ${id}`).toBeDefined();
        const actual = toWire(found as Record<string, unknown>);
        for (const [key, value] of Object.entries(expected)) {
          if (typeof value === 'string' && TIMESTAMP.test(value) && !timestamps.has(value)) {
            expect(actual[key], `${at}: ${entity} ${id} ${key}`).toMatch(TIMESTAMP);
          } else {
            expect(actual[key], `${at}: ${entity} ${id} ${key}`).toEqual(value);
          }
        }
      }
    }
    for (const [entity, ids] of Object.entries(step.absent ?? {}) as [SyncEntity, string[]][]) {
      const found = await database.db
        .select()
        .from(tableOf(entity))
        .where(inArray(column(entity, 'id'), ids));
      expect(found, `${at}: ${entity} absent`).toEqual([]);
    }
    for (const { entity, where, count } of step.count ?? []) {
      const conditions: SQL[] = Object.entries(where).map(([key, value]) => eq(column(entity, key), value));
      const found = await database.db
        .select()
        .from(tableOf(entity))
        .where(and(...conditions));
      expect(found.length, `${at}: count of ${entity} where ${JSON.stringify(where)}`).toBe(count);
    }
  }
});
