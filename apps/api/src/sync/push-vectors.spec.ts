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
  type SyncEntity,
  type SyncVector,
  type SyncVectorStep,
  syncEntities,
  syncVectorSchema,
} from '@thrustq/shared';
import { and, eq, getTableColumns, inArray, max, type SQL, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import type { Db } from '../database/database.js';
import { issueAlias, project, user, workspace, workspaceCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspaceCounter } from './change-writer.js';
import { syncTableOf } from './sync-rows.js';

// The shared vectors (packages/shared/sync-vectors/README.md) against the real endpoints. The server runner:
// - seeds each vector into an empty database,
// - sends every `push` step as its actor and compares the answer,
// - sends every `pull` step that #155 covers (a cursor, plain changes) and compares the answer as the README says,
// - checks every `expect_server` step against the tables,
// - skips `act` and `expect_client` (client steps).
//
// SKIPPED UNTIL #156: a `pull` whose request has `cursor: null` or whose answer has a `purge` or a `bootstrap` (the
// first sync and access changes). Pull is read-only, so skipping one changes nothing later steps see; its answer's
// cursor is bound to the workspace's `last_seq` at that step, which is the cursor that pull answers.

const vectorsDirectory = dirname(createRequire(import.meta.url).resolve('@thrustq/shared/sync-vectors/README.md'));
const vectors: SyncVector[] = readdirSync(vectorsDirectory)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => syncVectorSchema.parse(JSON.parse(readFileSync(join(vectorsDirectory, file), 'utf8'))));

const tableOf = syncTableOf;

const toCamel = (key: string) => key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
const toSnake = (key: string) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

type Columns = ReturnType<typeof getTableColumns<PgTable>>;
const columnsOf = (entity: SyncEntity): Columns => getTableColumns(tableOf(entity));

const column = (entity: SyncEntity, wireKey: string) => {
  const found = columnsOf(entity)[toCamel(wireKey)];
  if (!found) throw new Error(`${entity} has no column ${wireKey}`);
  return found;
};

/** A wire row as the table's insert values: camelCase keys, timestamps as dates. */
function fromWire(entity: SyncEntity, row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      toCamel(key),
      column(entity, key).columnType === 'PgTimestamp' && typeof value === 'string' ? new Date(value) : value,
    ]),
  );
}

/** A table row in wire form: snake_case keys, timestamps as RFC 3339 with milliseconds. */
function toWire(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [toSnake(key), value instanceof Date ? value.toISOString() : value]),
  );
}

/** Seeds a vector as the README says ("Seeding"): directly, without changes, in one transaction. */
async function seed(db: Db, vector: SyncVector): Promise<void> {
  const createdAt = vector.seed.workspace?.[0]?.created_at;
  await db.transaction(async (tx) => {
    for (const entity of syncEntities) {
      const rows = (vector.seed[entity] ?? []) as Record<string, unknown>[];
      if (rows.length === 0) continue;
      // The wire doesn't carry a user's timestamps: the workspace's `created_at`.
      const values = rows.map((row) =>
        fromWire(entity, entity === 'user' ? { created_at: createdAt, updated_at: createdAt, ...row } : row),
      );
      await tx.insert(tableOf(entity)).values(values as never);
    }
    for (const { id } of vector.seed.workspace ?? []) await createWorkspaceCounter(tx, id);
    // `next_issue_number`: one more than the highest number of the project's aliases.
    const highest = await tx
      .select({ projectId: issueAlias.projectId, number: max(issueAlias.number) })
      .from(issueAlias)
      .groupBy(issueAlias.projectId);
    for (const { projectId, number } of highest) {
      await tx
        .update(project)
        .set({ nextIssueNumber: (number ?? 0) + 1, updatedAt: sql`${project.updatedAt}` })
        .where(eq(project.id, projectId));
    }
  });
}

/** Empties every table: every row belongs to a workspace or a user, so the cascade reaches them all. */
async function empty(db: Db): Promise<void> {
  await db.execute(sql`truncate table ${workspace}, ${user} cascade`);
}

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

/** A pull step of the first sync, or one whose answer purges or bootstraps: #156. */
function needs156(step: Extract<SyncVectorStep, { do: 'pull' }>): boolean {
  const body = step.response.body as {
    purge?: { teams: string[]; projects: string[] };
    bootstrap?: { workspace: boolean; teams: string[]; projects: string[] };
  };
  const { purge, bootstrap } = body;
  return (
    step.request.cursor === null ||
    (purge?.teams.length ?? 0) + (purge?.projects.length ?? 0) > 0 ||
    (bootstrap?.teams.length ?? 0) + (bootstrap?.projects.length ?? 0) > 0 ||
    bootstrap?.workspace === true
  );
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
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  /** The pull steps that ran, not skipped for #156. */
  const ranPulls: string[] = [];

  it('has vectors to run, each consistent', () => {
    expect(vectors.length).toBeGreaterThan(0);
    for (const vector of vectors) expect(checkSyncVector(vector), vector.name).toEqual([]);
  });

  it.each(vectors.map((vector) => [vector.name, vector] as const))('%s', async (_name, vector) => {
    await empty(database.db);
    await seed(database.db, vector);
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

  it('ran the pull steps with a cursor and plain changes', () => {
    expect(ranPulls).toHaveLength(7);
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
    if (expected.status === 200 && body.type === 'changes' && needs156(step)) {
      // #156: the first sync and access changes. The cursor that pull would answer is the counter now.
      const [counter] = await database.db
        .select()
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, step.request.workspace_id));
      bindCursor(context.bound, String(body.cursor), String(counter?.lastSeq ?? 0), at);
      return;
    }
    ranPulls.push(at);
    const cursor = step.request.cursor === null ? null : context.bound.cursors.get(step.request.cursor);
    if (cursor === undefined) throw new Error(`${at}: cursor "${step.request.cursor}" was never answered`);
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, actor.user_id)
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
