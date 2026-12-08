import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  checkSyncVector,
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
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  comment,
  issue,
  issueAlias,
  issueLabel,
  label,
  project,
  projectMember,
  team,
  teamMember,
  user,
  workspace,
  workspaceMember,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspaceCounter } from './change-writer.js';

// The shared push vectors (packages/shared/sync-vectors/README.md) against the real endpoint. The server runner:
// - seeds each vector into an empty database,
// - sends every `push` step as its actor and compares the answer,
// - checks every `expect_server` step against the tables,
// - skips `act` and `expect_client` (client steps) and, until the pull endpoint exists (#155), `pull` steps. Pull is
//   read-only, so skipping it changes nothing the push and server steps see. #155 runs them here.

const vectorsDirectory = dirname(createRequire(import.meta.url).resolve('@thrustq/shared/sync-vectors/README.md'));
const vectors: SyncVector[] = readdirSync(vectorsDirectory)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => syncVectorSchema.parse(JSON.parse(readFileSync(join(vectorsDirectory, file), 'utf8'))));

/** The table of each synced entity. `saved_view` has no table yet (the saved views issue); no vector seeds it. */
const tables: Partial<Record<SyncEntity, PgTable>> = {
  workspace,
  user,
  workspace_member: workspaceMember,
  label,
  team,
  team_member: teamMember,
  project,
  project_member: projectMember,
  issue,
  issue_alias: issueAlias,
  issue_label: issueLabel,
  comment,
  activity_event: activityEvent,
  activity_event_ref: activityEventRef,
  assignment_marker: assignmentMarker,
};

const tableOf = (entity: SyncEntity): PgTable => {
  const table = tables[entity];
  if (!table) throw new Error(`The runner has no table for ${entity}`);
  return table;
};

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

describe.runIf(hasTestDatabase)('the push vectors against POST /api/sync/push', () => {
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

  it('has vectors to run, each consistent', () => {
    expect(vectors.length).toBeGreaterThan(0);
    for (const vector of vectors) expect(checkSyncVector(vector), vector.name).toEqual([]);
  });

  it.each(vectors.map((vector) => [vector.name, vector] as const))('%s', async (_name, vector) => {
    await empty(database.db);
    await seed(database.db, vector);
    const timestamps = seedTimestamps(vector);
    const serverValues = new Set(vector.server_values ?? []);

    for (const [index, step] of vector.steps.entries()) {
      const at = `${vector.name}, step ${index} (${step.do})${step.note ? `: ${step.note}` : ''}`;
      if (step.do === 'push') await runPush(vector, step, at);
      if (step.do === 'expect_server') await runExpectServer(step, at, timestamps, serverValues);
    }
  });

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
