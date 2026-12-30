// The messages of POST /api/sync/pull and POST /api/sync/push (docs/architecture/sync-protocol.md).
// Requests are strict: unknown keys are a `400 validation_failed`. Responses drop keys a client doesn't know.
import { z } from 'zod';
import { apiErrorIssueSchema } from '../api-error.js';
import { type SyncChange, syncChangeSchema, syncEntities } from './rows.js';
import { cursorSchema, isUnique, uuid7Schema, uuidSchema } from './types.js';

/** The protocol version this code speaks. */
export const SYNC_PROTOCOL_VERSION = 1;

/** Limits of version 1 (spec, decision 19). */
export const SYNC_LIMITS = {
  /** Mutations in one push. */
  mutationsPerPush: 100,
  /** Characters of a mutation name. */
  mutationNameLength: 64,
  /** Entries of an ID array argument. */
  idsPerArgument: 100,
  /** Entries of `member_ids`. */
  memberIds: 500,
  /** Request body size the server accepts, in bytes. */
  requestBytes: 4 * 1024 * 1024,
  /** Push size a client keeps under, in bytes. */
  pushBytes: 1024 * 1024,
} as const;

/**
 * Read first, before the request schema (checks 2 and 3 of "Every request"): an old client's body may not match the
 * current schema, and an unsupported version is answered `upgrade_required` or `503`, not `400`.
 */
export const syncProtocolVersionProbeSchema = z.looseObject({ protocol_version: z.int() });

const protocolVersion = z.literal(SYNC_PROTOCOL_VERSION);
const uniqueIds = z.array(uuidSchema).refine(isUnique, 'Must be unique');

/**
 * The header of a push and a pull that names the person the client syncs for. The server answers `401` when the
 * session is someone else's (sync-protocol.md, "Every request").
 */
export const SYNC_USER_HEADER = 'x-thrustq-user';

/**
 * Names the closed lists the client knows: a value added to one since is left out of the answers to a build that doesn't
 * send it (`apps/api/src/sync/earlier-build.ts`). Raise `SYNC_BUILD` with every such value.
 */
export const SYNC_BUILD_HEADER = 'x-thrustq-build';
/** 2: the `pull_request` notification type. A build without the header is 1. */
export const SYNC_BUILD = 2;

/**
 * `GET /api/live` (sync-protocol.md, Live updates): server-sent events that only say a pull is worth making, `ready`
 * once the connection is watched and `changed` when the person's own rows have changed. No event carries data.
 */
export const LIVE_PATH = '/api/live';
export const liveQuerySchema = z.strictObject({ workspace_id: uuidSchema });
export type LiveQuery = z.infer<typeof liveQuerySchema>;

export const pullRequestSchema = z
  .strictObject({
    protocol_version: protocolVersion,
    workspace_id: uuidSchema,
    /** `null` on the first sync and after a `reset`. */
    cursor: cursorSchema.nullable(),
    /** Every team and project whose rows the confirmed copy holds. */
    held: z.strictObject({ teams: uniqueIds, projects: uniqueIds }),
  })
  .refine(
    (request) => request.cursor !== null || (request.held.teams.length === 0 && request.held.projects.length === 0),
    {
      message: 'Must be empty when cursor is null',
      path: ['held'],
    },
  );
export type PullRequest = z.infer<typeof pullRequestSchema>;

const scopeLists = z.object({ teams: z.array(uuidSchema), projects: z.array(uuidSchema) });

export const pullChangesResponseSchema = z.object({
  type: z.literal('changes'),
  /** Send it with the next pull. Always present. */
  cursor: cursorSchema,
  /** Held scopes the person can't see any more. */
  purge: scopeLists,
  /** Newly held scopes; their snapshot is in `changes`. `workspace` only for `cursor: null`. */
  bootstrap: scopeLists.extend({ workspace: z.boolean() }),
  changes: z.array(syncChangeSchema),
});

export const syncResetReasonSchema = z.enum(['cursor_invalid', 'cursor_ahead', 'cursor_expired', 'inconsistent']);

/** Delete the confirmed copy, keep the queue, pull again with `cursor: null`. `reason` is for logs only. */
export const pullResetResponseSchema = z.object({ type: z.literal('reset'), reason: syncResetReasonSchema });

/** Answers pull and push alike. The client keeps its copy and queue and updates the app. */
export const upgradeRequiredResponseSchema = z.object({
  type: z.literal('upgrade_required'),
  min_protocol_version: z.int().positive(),
});

export const pullResponseSchema = z.discriminatedUnion('type', [
  pullChangesResponseSchema,
  pullResetResponseSchema,
  upgradeRequiredResponseSchema,
]);
export type PullResponse = z.infer<typeof pullResponseSchema>;

/** `(client_id, mutation_id, name, args)`; `client_id` is sent once per push. Only the envelope is checked here. */
export const mutationEnvelopeSchema = z.strictObject({
  mutation_id: uuid7Schema,
  /** An unknown name is a per-mutation rejection, not a request error. */
  name: z.string().min(1).max(SYNC_LIMITS.mutationNameLength),
  /** Checked per mutation against the registry, so bad arguments reject one mutation, not the request. */
  args: z.record(z.string(), z.unknown()),
});
export type MutationEnvelope = z.infer<typeof mutationEnvelopeSchema>;

export const pushRequestSchema = z.strictObject({
  protocol_version: protocolVersion,
  workspace_id: uuidSchema,
  /** The client installation, made once per local database. */
  client_id: uuid7Schema,
  /** Oldest first. A duplicate `mutation_id` gets the result of its first occurrence. */
  mutations: z.array(mutationEnvelopeSchema).min(1).max(SYNC_LIMITS.mutationsPerPush),
});
export type PushRequest = z.infer<typeof pushRequestSchema>;

/** Why a mutation was rejected. Final and stored; a retry gets the same. */
export const rejectionCodeSchema = z.enum([
  'unknown_mutation',
  'validation_failed',
  'not_found',
  'forbidden',
  'archived',
  'description_conflict',
  'comment_deleted',
  'assignee_no_access',
  'id_conflict',
  'invalid_parent',
  'invalid_cycle',
  'invalid_label',
  'label_name_taken',
  'status_name_taken',
  'last_status',
  'prefix_taken',
  'last_owner',
  'triage_project',
  'membership_invalid',
  'invalid_team',
]);
export type RejectionCode = z.infer<typeof rejectionCodeSchema>;

export const appliedResultSchema = z.object({
  mutation_id: uuid7Schema,
  status: z.literal('applied'),
  /** The mutation's result, `{}` for most. Its schema is in the mutation registry. */
  result: z.record(z.string(), z.unknown()),
});

export const rejectedResultSchema = z.object({
  mutation_id: uuid7Schema,
  status: z.literal('rejected'),
  code: rejectionCodeSchema,
  /** English, for logs. The UI chooses its text from `code`. */
  message: z.string(),
  details: z
    .object({
      /** `validation_failed`: as in the API error body. */
      issues: z.array(apiErrorIssueSchema).optional(),
      /** `description_conflict`: the issue's `description_version`, or a document's `content_version`. */
      current_version: z.int().nonnegative().optional(),
    })
    .optional(),
});

/** Not stored and not applied: send it again. Only the last result of a push can be one. */
export const errorResultSchema = z.object({
  mutation_id: uuid7Schema,
  status: z.literal('error'),
  code: z.literal('internal_error'),
  message: z.string(),
});

export const mutationResultSchema = z.discriminatedUnion('status', [
  appliedResultSchema,
  rejectedResultSchema,
  errorResultSchema,
]);
export type MutationResultEntry = z.infer<typeof mutationResultSchema>;

/** `results[i]` belongs to `mutations[i]`; shorter than `mutations` only when the last entry is an `error`. */
export const pushResultsResponseSchema = z.object({
  type: z.literal('results'),
  results: z.array(mutationResultSchema),
});

export const pushResponseSchema = z.discriminatedUnion('type', [
  pushResultsResponseSchema,
  upgradeRequiredResponseSchema,
]);
export type PushResponse = z.infer<typeof pushResponseSchema>;

/**
 * The changes as a client keeps them: a `page_notification` (#810) is a `notification` with `issue_id: null`, so the
 * Inbox reads one table. The wire keeps them apart, so a client from before them reads its notifications as it did.
 */
export function asNotificationChanges(changes: readonly SyncChange[]): SyncChange[] {
  return changes.map((change) => {
    if (change.entity !== 'page_notification') return change;
    if (change.op === 'delete') return { ...change, entity: 'notification' };
    return { ...change, entity: 'notification', row: { ...change.row, issue_id: null } };
  });
}

const knownEntities: ReadonlySet<string> = new Set(syncEntities);

/** Not a change of an entity this client doesn't know (spec, Versioning). Says nothing about whether it is valid. */
const isKnownChange = (change: unknown) =>
  !(change !== null && typeof change === 'object' && 'entity' in change) || knownEntities.has(String(change.entity));

/** The media type of a first sync sent one change a line (sync-protocol.md, "A first sync as lines"). */
export const PULL_LINES_TYPE = 'application/x-ndjson';

const pullLinesHeadSchema = pullChangesResponseSchema.omit({ changes: true });
const pullLinesEndSchema = z.object({ end: z.int().nonnegative() });

/**
 * Reads a first sync sent as lines, as `parsePullResponse` reads it sent as one JSON value: each line is checked as it
 * comes, so the whole answer is never one string. `line` takes the lines in order, without their line break; `response`
 * returns what they add up to. Both throw when the answer is not valid, and `response` also when its end line has not
 * come: an answer cut short is no answer.
 */
export function pullLinesReader(): { line(text: string): void; response(): PullResponse } {
  let head: z.infer<typeof pullLinesHeadSchema> | undefined;
  let ended = false;
  let lines = 0;
  const changes: z.infer<typeof syncChangeSchema>[] = [];
  return {
    line(text) {
      if (ended) throw new Error('A pull answer goes on after its end line');
      const value: unknown = JSON.parse(text);
      if (head === undefined) {
        head = pullLinesHeadSchema.parse(value);
      } else if (value !== null && typeof value === 'object' && 'end' in value) {
        if (pullLinesEndSchema.parse(value).end !== lines) throw new Error('A pull answer has lines missing');
        ended = true;
      } else {
        lines++;
        if (isKnownChange(value)) changes.push(syncChangeSchema.parse(value));
      }
    },
    response() {
      if (head === undefined || !ended) throw new Error('A pull answer ended before its end line');
      return { ...head, changes };
    },
  };
}

/**
 * How a client reads a pull response: changes for entities it doesn't know are dropped before validation, as are
 * unknown keys (spec, Versioning). Throws a `ZodError` when the response is not valid.
 */
export function parsePullResponse(body: unknown): PullResponse {
  if (body !== null && typeof body === 'object' && 'changes' in body && Array.isArray(body.changes)) {
    const changes: unknown[] = body.changes.filter(isKnownChange);
    return pullResponseSchema.parse({ ...body, changes });
  }
  return pullResponseSchema.parse(body);
}
