import 'reflect-metadata';
import { readFileSync, writeFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { asNotificationChanges, type SyncVector, syncEntities } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CLOCK } from '../common/clock.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createPinnedClock } from '../test/fixed-clock.js';
import { emptyDatabase, seedVector } from '../test/vector-seed.js';

// A tool, not a test: it writes a shared vector (packages/shared/sync-vectors/README.md, "Recording a vector"). Give it
// the steps of a vector without the answers, and it sends them to the real API as their actors, writes down what the
// server says and saves the finished vector. Then read every answer against the protocol document before keeping it:
// a recorded answer is a claim about the protocol, not a snapshot of the code.
//
//   RECORD_VECTOR_IN=steps.json RECORD_VECTOR_OUT=packages/shared/sync-vectors/17-name.json \
//     pnpm --filter @thrustq/api test src/sync/record-vector.spec.ts
//
// In the input, a `pull` or `push` step has `response: null`, a pull names the cursor of an earlier answer as
// `<actor>-<n>` (the n-th answer to that actor) and leaves `held` out: it is what the client's engine would send (what
// it held, minus what was purged, plus what was bootstrapped). Rows of `expect_client` may leave `id` out when it is an
// ID the server made: it is looked up in the answers. Without the two variables the test does nothing.

const inputPath = process.env.RECORD_VECTOR_IN;
const outputPath = process.env.RECORD_VECTOR_OUT;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** Timestamps the server made are not compared, so they are written as this one. */
const SERVER_TIME = '2026-12-09T10:00:00.000Z';

type Scopes = { teams: string[]; projects: string[] };
// biome-ignore lint/suspicious/noExplicitAny: a vector being written is plain JSON, not yet checked by its schema
type Step = Record<string, any>;
type Recording = Omit<SyncVector, 'steps'> & { steps: Step[] };

/** Maps every string of a JSON value; `visit` returns a replacement or undefined to keep it. */
function mapStrings(value: unknown, visit: (text: string) => string | undefined): unknown {
  if (typeof value === 'string') return visit(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, visit));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, visit)]));
  }
  return value;
}

const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];

describe.runIf(hasTestDatabase && inputPath && outputPath)('record a vector', () => {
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

  it('sends the steps and writes the vector', { timeout: 120_000 }, async () => {
    const vector = JSON.parse(readFileSync(inputPath as string, 'utf8')) as Recording;
    await emptyDatabase(database.db);
    await seedVector(database.db, vector as unknown as SyncVector);
    clock.pin(vector.today);

    // IDs the vector names (seed, requests, actors) are known; any other ID in an answer is the server's.
    const known = new Set<string>();
    const seedTimes = new Set<string>();
    mapStrings(vector.seed, (text) => {
      if (UUID.test(text)) known.add(text);
      if (TIMESTAMP.test(text)) seedTimes.add(text);
      return undefined;
    });
    for (const step of vector.steps) {
      mapStrings([step.request, step.mutation], (text) => {
        if (UUID.test(text)) known.add(text);
        return undefined;
      });
    }
    for (const actor of Object.values(vector.actors)) {
      known.add(actor.user_id);
      known.add(actor.client_id);
    }
    const serverValues = new Map<string, string>();
    const asWritten = (value: unknown) =>
      mapStrings(value, (text) => {
        if (UUID.test(text) && !known.has(text)) {
          const assigned =
            serverValues.get(text) ?? `0193b000-0000-7000-8000-${String(serverValues.size + 1).padStart(12, '0')}`;
          serverValues.set(text, assigned);
          return assigned;
        }
        return TIMESTAMP.test(text) && !seedTimes.has(text) ? SERVER_TIME : undefined;
      });

    const cursors = new Map<string, string>();
    const answers = new Map<string, number>();
    const held = new Map<string, Scopes>();
    for (const step of vector.steps) {
      if (step.do !== 'pull' && step.do !== 'push') continue;
      const actor = vector.actors[step.actor];
      if (!actor) throw new Error(`unknown actor ${step.actor}`);
      if (step.do === 'push') {
        const response = await request(app.getHttpServer())
          .post('/api/sync/push')
          .set(TEST_USER_HEADER, actor.user_id)
          .send(step.request);
        step.response = { status: response.status, body: asWritten(response.body) };
        continue;
      }
      const wanted: string | null = step.request.cursor;
      const cursor = wanted === null ? null : cursors.get(wanted);
      if (cursor === undefined) throw new Error(`the cursor ${wanted} was never answered`);
      const before =
        wanted === null ? { teams: [], projects: [] } : (held.get(step.actor) ?? { teams: [], projects: [] });
      step.request.held = before;
      const response = await request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, actor.user_id)
        .send({ ...step.request, cursor });
      // biome-ignore lint/suspicious/noExplicitAny: the answer is read before the schema has seen it
      const body = response.body as Record<string, any>;
      if (response.status === 200 && body.type === 'changes') {
        const name = `${step.actor}-${(answers.get(step.actor) ?? 0) + 1}`;
        answers.set(step.actor, (answers.get(step.actor) ?? 0) + 1);
        cursors.set(name, body.cursor);
        body.cursor = name;
        held.set(step.actor, {
          teams: union(
            before.teams.filter((teamId) => !body.purge.teams.includes(teamId)),
            body.bootstrap.teams,
          ),
          projects: union(
            before.projects.filter((projectId) => !body.purge.projects.includes(projectId)),
            body.bootstrap.projects,
          ),
        });
      }
      step.response = { status: response.status, body: asWritten(body) };
    }
    vector.server_values = [...serverValues.values()];

    // Rows of `expect_client` that name an ID the server made: find it by the other columns they list.
    const answered: Record<string, Record<string, unknown>[]> = Object.fromEntries(
      // biome-ignore lint/suspicious/noExplicitAny: seed rows by entity
      syncEntities.map((entity) => [entity, [...((vector.seed as any)[entity] ?? [])]]),
    );
    for (const step of vector.steps) {
      const changes = step.do === 'pull' && step.response.status === 200 ? (step.response.body.changes ?? []) : [];
      // As a client holds them: a `page_notification` is a `notification`.
      for (const change of asNotificationChanges(changes)) {
        if (change.op === 'upsert') answered[change.entity]?.push(change.row);
      }
    }
    for (const step of vector.steps) {
      if (step.do !== 'expect_client') continue;
      for (const [entity, wantedRows] of Object.entries<Record<string, unknown>[]>(step.view ?? {})) {
        for (const wantedRow of wantedRows) {
          if (wantedRow.id !== undefined) continue;
          const matches = new Set(
            (answered[entity] ?? [])
              .filter((row) => Object.entries(wantedRow).every(([key, value]) => row[key] === value))
              .map((row) => row.id),
          );
          expect(matches.size, `${entity} ${JSON.stringify(wantedRow)} must match exactly one answered row`).toBe(1);
          wantedRow.id = [...matches][0];
        }
      }
    }
    writeFileSync(outputPath as string, `${JSON.stringify(vector, null, 2)}\n`);
  });
});
