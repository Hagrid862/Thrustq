// The shared test vector format (packages/shared/sync-vectors/README.md). Server tests and every client run the same
// JSON files, so the TypeScript and the Swift implementations can't drift apart (ADR 0002, Testing).
import { z } from 'zod';
import { apiErrorSchema } from '../api-error.js';
import {
  type MutationEnvelope,
  mutationEnvelopeSchema,
  pullRequestSchema,
  pullResponseSchema,
  pushRequestSchema,
  pushResponseSchema,
} from './messages.js';
import { mutationRegistry } from './mutations.js';
import { type SyncEntity, syncEntities, syncEntitySchema, syncRowSchemas } from './rows.js';
import { dateSchema, uuid7Schema, uuidSchema } from './types.js';

const actorName = z.string().regex(/^[a-z][a-z0-9_]*$/);

/** A non-200 answer: the API's one error body. */
const errorResponse = z.strictObject({
  status: z.literal([400, 401, 404, 409, 429, 500, 503]),
  body: apiErrorSchema,
});

function response<T extends z.ZodType>(body: T) {
  return z.union([z.strictObject({ status: z.literal(200), body }), errorResponse]);
}

/** Rows by entity. Each lists `id` and the columns to compare; columns left out are not compared. */
const partialRows = z.partialRecord(syncEntitySchema, z.array(z.looseObject({ id: uuidSchema })));
const idsByEntity = z.partialRecord(syncEntitySchema, z.array(uuidSchema));

const note = z.string().optional();

export const syncVectorStepSchema = z.discriminatedUnion('do', [
  /** The actor sends this pull; the server must answer this. */
  z.strictObject({
    do: z.literal('pull'),
    note,
    actor: actorName,
    request: pullRequestSchema,
    response: response(pullResponseSchema),
  }),
  /** The actor sends this push; the server must answer this. */
  z.strictObject({
    do: z.literal('push'),
    note,
    actor: actorName,
    /** The actor's last push sent again, as after a lost response: same request, same answer. Client runners skip it. */
    retry: z.literal(true).optional(),
    request: pushRequestSchema,
    response: response(pushResponseSchema),
  }),
  /** The person makes a change on their device: the client queues it. Server runners skip it. */
  z.strictObject({ do: z.literal('act'), note, actor: actorName, mutation: mutationEnvelopeSchema }),
  /** What the actor's device shows now: the confirmed copy with the queue replayed. Server runners skip it. */
  z.strictObject({
    do: z.literal('expect_client'),
    note,
    actor: actorName,
    view: partialRows.optional(),
    absent: idsByEntity.optional(),
    /** Strings that appear nowhere in the local database: IDs and names of things the person can't see. */
    lacks: z.array(z.string().min(1)).optional(),
    /** Queue entries not yet applied. */
    pending: z.int().nonnegative().optional(),
  }),
  /** What the server's tables hold now. Client runners skip it. */
  z.strictObject({
    do: z.literal('expect_server'),
    note,
    rows: partialRows.optional(),
    absent: idsByEntity.optional(),
    count: z
      .array(
        z.strictObject({
          entity: syncEntitySchema,
          where: z.record(z.string(), z.unknown()),
          count: z.int().nonnegative(),
        }),
      )
      .optional(),
  }),
]);
export type SyncVectorStep = z.infer<typeof syncVectorStepSchema>;

const seedSchema = z.strictObject(
  Object.fromEntries(syncEntities.map((entity) => [entity, z.array(syncRowSchemas[entity]).optional()])) as {
    [E in SyncEntity]: z.ZodOptional<z.ZodArray<(typeof syncRowSchemas)[E]>>;
  },
);

export const syncVectorSchema = z.strictObject({
  /** The version of this format. */
  format: z.literal(1),
  protocol_version: z.literal(1),
  /** The file name without `.json`. */
  name: z.string().regex(/^[0-9]+-[a-z0-9-]+$/),
  title: z.string().min(1),
  /** Where the case comes from, e.g. a spike case or a bug. */
  source: z.string().optional(),
  /** The people of the vector: who signs in, and their client installation. */
  actors: z.record(actorName, z.strictObject({ user_id: uuidSchema, client_id: uuid7Schema })),
  /** Actors whose device a client runner simulates. The other actors' steps only happen on the server. */
  clients: z.array(actorName),
  /** The server's rows before the first step, in wire form. Seeded directly, without change log entries. */
  seed: seedSchema,
  /**
   * The day the server runner pretends it is (`YYYY-MM-DD`, UTC). Only a vector whose answers depend on the date needs
   * it (cycles); client runners ignore it, because they replay the answers as written.
   */
  today: dateSchema.optional(),
  /** IDs in responses that the server makes. A runner binds each to the actual ID at its first appearance. */
  server_values: z.array(uuidSchema).optional(),
  steps: z.array(syncVectorStepSchema).min(1),
});
export type SyncVector = z.infer<typeof syncVectorSchema>;

/**
 * The mutations the vectors apply: every name that has a `push` step whose result for it is `applied` (a rejection
 * alone doesn't show the mutation working). The guard test compares it with the registry, so a new mutation without a
 * vector fails the build.
 */
export function appliedMutations(vectors: readonly SyncVector[]): Set<string> {
  const applied = new Set<string>();
  for (const vector of vectors) {
    for (const step of vector.steps) {
      if (step.do !== 'push' || step.response.status !== 200 || step.response.body.type !== 'results') continue;
      for (const [index, result] of step.response.body.results.entries()) {
        const mutation = step.request.mutations[index];
        if (mutation && result.status === 'applied') applied.add(mutation.name);
      }
    }
  }
  return applied;
}

/**
 * Checks what the schema can't: that the steps fit together. Returns the problems, empty when there are none.
 * Run by the unit tests on every vector, so a runner can trust a vector that is in the repository.
 */
export function checkSyncVector(vector: SyncVector): string[] {
  const problems: string[] = [];
  const workspaceId = vector.seed.workspace?.[0]?.id;
  const clients = new Set(vector.clients);
  const queued = new Map<string, MutationEnvelope>();
  const cursors = new Map<string, Set<string>>();
  const pushes = new Map<string, PushStep>();
  const seedIds = new Set(syncEntities.flatMap((entity) => (vector.seed[entity] ?? []).map((row) => row.id)));

  if (vector.seed.workspace?.length !== 1) problems.push('The seed needs exactly one workspace');
  for (const client of vector.clients) if (!vector.actors[client]) problems.push(`Client ${client} is not an actor`);
  for (const id of vector.server_values ?? []) if (seedIds.has(id)) problems.push(`Server value ${id} is in the seed`);

  vector.steps.forEach((step, index) => {
    const at = `step ${index} (${step.do})`;
    if ('actor' in step) {
      if (!vector.actors[step.actor]) problems.push(`${at}: unknown actor ${step.actor}`);
      if ((step.do === 'act' || step.do === 'expect_client') && !clients.has(step.actor)) {
        problems.push(`${at}: ${step.actor} is not in clients`);
      }
    }
    if (step.do === 'act') queued.set(step.mutation.mutation_id, step.mutation);
    if (step.do === 'pull') {
      const seen = cursors.get(step.actor) ?? new Set<string>();
      cursors.set(step.actor, seen);
      if (step.request.workspace_id !== workspaceId) problems.push(`${at}: workspace_id is not the seed's workspace`);
      if (step.request.cursor !== null && !seen.has(step.request.cursor)) {
        problems.push(`${at}: cursor "${step.request.cursor}" was never answered to ${step.actor}`);
      }
      if (step.response.status === 200 && step.response.body.type === 'changes') {
        seen.add(step.response.body.cursor);
        const keys = step.response.body.changes.map((change) => `${change.entity}:${change.id}`);
        if (new Set(keys).size !== keys.length) problems.push(`${at}: an (entity, id) appears twice in changes`);
      }
    }
    if (step.do === 'push') {
      const actor = vector.actors[step.actor];
      if (step.request.workspace_id !== workspaceId) problems.push(`${at}: workspace_id is not the seed's workspace`);
      if (actor && step.request.client_id !== actor.client_id) problems.push(`${at}: client_id is not the actor's`);
      if (clients.has(step.actor)) {
        for (const mutation of step.request.mutations) {
          const act = queued.get(mutation.mutation_id);
          if (!act || !sameJson(act, mutation)) {
            problems.push(`${at}: ${mutation.mutation_id} was not queued by an earlier act step`);
          }
        }
      }
      if (step.response.status === 200 && step.response.body.type === 'results') {
        problems.push(...checkResults(at, step.request.mutations, step.response.body.results));
      }
      if (step.retry) problems.push(...checkRetry(at, step, pushes.get(step.actor)));
      pushes.set(step.actor, step);
    }
  });
  return problems;
}

type PushStep = Extract<SyncVectorStep, { do: 'push' }>;

/**
 * A retry is the idempotency case: the server has seen exactly this request and answers it as before. That holds only
 * for stored results: an `error` result is not stored, so the mutation runs again on the retry, against the data as it
 * is then, and may answer differently (sync-protocol.md, "Batch semantics"). A vector shows that as a plain push.
 */
function checkRetry(at: string, retry: PushStep, original: PushStep | undefined): string[] {
  if (!original) return [`${at}: no earlier push by ${retry.actor} to retry`];
  const problems: string[] = [];
  const { response } = original;
  const results = response.status === 200 && response.body.type === 'results' ? response.body.results : [];
  if (results.some((result) => result.status === 'error')) {
    problems.push(`${at}: the push it retries has an error result, which is not stored: send it as a plain push`);
  }
  if (!sameJson(retry.request, original.request)) {
    problems.push(`${at}: the retry's request differs from the push it retries`);
  }
  if (!sameJson(retry.response, original.response, ['message', 'requestId'])) {
    problems.push(`${at}: the retry's response differs from the push it retries`);
  }
  return problems;
}

/** Equal as JSON, whatever the order of the keys. `ignore` names keys that runners don't compare. */
function sameJson(a: unknown, b: unknown, ignore: readonly string[] = []): boolean {
  const canonical = (value: unknown) =>
    JSON.stringify(value, (_key, item: unknown) =>
      item !== null && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(
            Object.entries(item)
              .filter(([key]) => !ignore.includes(key))
              .sort(([x], [y]) => (x < y ? -1 : 1)),
          )
        : item,
    );
  return canonical(a) === canonical(b);
}

type Results = Extract<z.infer<typeof pushResponseSchema>, { type: 'results' }>['results'];

function checkResults(at: string, mutations: readonly MutationEnvelope[], results: Results): string[] {
  const problems: string[] = [];
  const short = results.length < mutations.length;
  if (results.length > mutations.length) problems.push(`${at}: more results than mutations`);
  if (short && results.at(-1)?.status !== 'error') problems.push(`${at}: fewer results, but the last is not an error`);
  results.forEach((result, i) => {
    const mutation = mutations[i];
    if (!mutation) return;
    if (result.mutation_id !== mutation.mutation_id) problems.push(`${at}: results[${i}] is for another mutation`);
    if (result.status === 'error') {
      if (i !== results.length - 1) problems.push(`${at}: an error result is not the last`);
      return;
    }
    const definition = mutationRegistry.get(mutation.name);
    const code = result.status === 'rejected' ? result.code : undefined;
    if (!definition) {
      if (code !== 'unknown_mutation') problems.push(`${at}: ${mutation.name} is not registered`);
      return;
    }
    const argsValid = definition.args.safeParse(mutation.args).success;
    if (argsValid !== (code !== 'validation_failed')) {
      problems.push(`${at}: the args of ${mutation.mutation_id} ${argsValid ? 'are valid' : 'are not valid'}`);
    }
    if (result.status === 'applied' && !definition.result.safeParse(result.result).success) {
      problems.push(`${at}: the result of ${mutation.mutation_id} doesn't match ${mutation.name}`);
    }
  });
  return problems;
}
