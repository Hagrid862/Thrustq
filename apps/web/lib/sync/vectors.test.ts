// The shared vectors (packages/shared/sync-vectors/README.md) against the web sync engine. The client runner: each
// actor in `clients` is a device with its own local database, store and engine. `pull` and `push` steps make that
// device sync now; its request must equal the step's, and it gets the step's response exactly as written. `act` queues
// the envelope through `mutate`, `expect_client` checks what the device shows and holds. Server-only steps are skipped.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  type MutationArgs,
  type MutationName,
  type SyncEntity,
  type SyncVector,
  type SyncVectorStep,
  syncEntities,
  syncVectorSchema,
} from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ENTITY_TABLES, type LocalDatabase, openLocalDatabase, readQueue } from '../local-db';
import { useFreshIndexedDb } from '../local-db/testing';
import { Store } from '../store/store';
import { SyncEngine } from './engine';
import { manualEnvironment } from './environment';
import { processLock } from './lock';

const directory = dirname(createRequire(import.meta.url).resolve('@thrustq/shared/sync-vectors/README.md'));
const files = readdirSync(directory)
  .filter((file) => file.endsWith('.json'))
  .sort();

type ExchangeStep = Extract<SyncVectorStep, { do: 'pull' | 'push' }>;

type Device = {
  db: LocalDatabase;
  store: Store;
  engine: SyncEngine;
  /** The step whose request this device is about to send. */
  step: ExchangeStep | null;
  /** The `mutation_id` the next `mutate` uses. */
  nextMutationId: string | null;
};

let devices: Device[] = [];

/** Answers the step's response, after checking the request is the step's. A non-200 answer throws, as the client does. */
function exchange(device: Device, kind: ExchangeStep['do'], request: unknown): unknown {
  const { step } = device;
  if (!step || step.do !== kind) throw new Error(`Unexpected ${kind} request`);
  device.step = null;
  expect(request).toEqual(step.request);
  if (step.response.status !== 200) throw new Error(`${step.response.status} ${step.response.body.code}`);
  return step.response.body;
}

async function openDevice(vector: SyncVector, actor: string): Promise<Device> {
  const { user_id: userId, client_id: clientId } = vector.actors[actor] as SyncVector['actors'][string];
  const workspaceId = vector.seed.workspace?.[0]?.id as string;
  const { db } = await openLocalDatabase(userId, workspaceId);
  await db.meta.update('sync', { client_id: clientId });
  const store = new Store();
  const device: Device = { db, store, engine: null as unknown as SyncEngine, step: null, nextMutationId: null };
  device.engine = new SyncEngine({
    db,
    store,
    userId,
    workspaceId,
    send: async (request) => exchange(device, 'push', request),
    sendPull: async (request) => exchange(device, 'pull', request),
    lock: processLock,
    pushDelay: null,
    environment: manualEnvironment(),
    newMutationId: () => {
      const mutationId = device.nextMutationId;
      if (!mutationId) throw new Error('No mutation_id for this mutation');
      device.nextMutationId = null;
      return mutationId;
    },
  });
  await device.engine.load();
  devices.push(device);
  return device;
}

/** Everything the device stores: the confirmed copy, the queue and the sync state, as one string. */
async function dump(db: LocalDatabase): Promise<string> {
  const tables = await Promise.all([...ENTITY_TABLES.map((entity) => db[entity].toArray()), readQueue(db)]);
  return JSON.stringify([tables, await db.meta.toArray()]);
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The timestamps of the seed: they compare exactly. Any other timestamp in an expected row is "one the client wrote". */
function seedTimestamps(vector: SyncVector): Set<string> {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === 'string' && TIMESTAMP.test(value)) found.add(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(vector.seed);
  return found;
}

async function expectClient(
  device: Device,
  step: Extract<SyncVectorStep, { do: 'expect_client' }>,
  timestamps: ReadonlySet<string>,
): Promise<void> {
  for (const entity of syncEntities) {
    for (const expected of step.view?.[entity] ?? []) {
      // The README's rule for timestamps (comparing responses) holds for views too: a timestamp that is not in the
      // seed stands for any valid one, such as the moment the person marked a marker as seen.
      const exact: Record<string, unknown> = {};
      const anyTime: string[] = [];
      for (const [key, value] of Object.entries(expected)) {
        if (typeof value === 'string' && TIMESTAMP.test(value) && !timestamps.has(value)) anyTime.push(key);
        else exact[key] = value;
      }
      const row = device.store.row(entity, expected.id);
      expect(row, `${entity} ${expected.id} in the view`).toMatchObject(exact);
      for (const key of anyTime) {
        expect((row as Record<string, unknown>)[key], `${entity} ${expected.id} ${key}`).toMatch(TIMESTAMP);
      }
    }
    for (const absentId of step.absent?.[entity as SyncEntity] ?? []) {
      expect(device.store.row(entity, absentId), `${entity} ${absentId} in the view`).toBeUndefined();
    }
  }
  if (step.lacks) {
    const stored = await dump(device.db);
    const shown = JSON.stringify(syncEntities.map((entity) => [...device.store.visible[entity].values()]));
    for (const text of step.lacks) {
      expect(stored.includes(text), `"${text}" in the local database`).toBe(false);
      expect(shown.includes(text), `"${text}" in the store`).toBe(false);
    }
  }
  if (step.pending !== undefined) {
    const pending = (await readQueue(device.db)).filter((entry) => entry.state === 'pending');
    expect(pending, 'pending queue entries').toHaveLength(step.pending);
  }
}

async function run(vector: SyncVector): Promise<number> {
  const clients = new Map<string, Device>();
  const timestamps = seedTimestamps(vector);
  for (const actor of vector.clients) clients.set(actor, await openDevice(vector, actor));
  let checked = 0;
  for (const [index, step] of vector.steps.entries()) {
    if (step.do === 'expect_server') continue;
    const device = clients.get(step.actor);
    if (!device) continue;
    const at = `step ${index} (${step.do}${step.note ? `: ${step.note}` : ''})`;
    if (step.do === 'pull') {
      device.step = step;
      const outcome = await device.engine.pull();
      expect(device.step, `${at}: the pull was sent`).toBeNull();
      if (step.response.status === 200 && step.response.body.type === 'changes') {
        expect(outcome, at).toMatchObject({ status: 'pulled', cursor: step.response.body.cursor });
      }
    } else if (step.do === 'push') {
      if (step.retry) continue;
      device.step = step;
      const outcome = await device.engine.push();
      expect(device.step, `${at}: the push was sent`).toBeNull();
      expect(outcome, at).toMatchObject({ batches: 1 });
    } else if (step.do === 'act') {
      device.nextMutationId = step.mutation.mutation_id;
      const name = step.mutation.name as MutationName;
      await device.engine.mutate(name, step.mutation.args as MutationArgs<typeof name>);
    } else {
      await expectClient(device, step, timestamps);
      checked++;
    }
  }
  return checked;
}

describe('the shared sync vectors against the web client', () => {
  beforeEach(() => {
    useFreshIndexedDb();
  });
  afterEach(() => {
    for (const device of devices) {
      device.engine.close();
      device.db.close();
    }
    devices = [];
  });

  it('runs every vector', () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });

  it.each(files)('%s', async (file) => {
    const vector = syncVectorSchema.parse(JSON.parse(readFileSync(join(directory, file), 'utf8')));
    expect(await run(vector)).toBeGreaterThan(0);
  });
});
