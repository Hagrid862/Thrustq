import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  mutationRegistry,
  mutationResultSchema,
  type PushRequest,
  uuid7Timestamp,
} from '@thrustq/shared';
import { and, eq, gt, lt, type SQL, sql } from 'drizzle-orm';
import { unionAll } from 'drizzle-orm/pg-core';
import { CLOCK, type Clock } from '../common/clock.js';
import { errorForLog, IdempotencyKeyReusedException, toApiIssues } from '../common/errors.js';
import { Database, type Transaction } from '../database/database.js';
import { clientMutationResult } from '../database/schema.js';
import { captureError } from '../monitoring/monitoring.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { mutationHandlers } from './handlers/index.js';
import { type MutationContext, MutationRejection, toRejection } from './mutation.js';

type AnyHandler = (args: unknown, context: MutationContext) => Promise<Record<string, unknown>>;

/**
 * The handler of a name, or undefined (unknown, or not implemented yet). The one place where a handler loses its
 * precise type: the registry's schema has just parsed its arguments.
 */
function handlerFor(name: string): AnyHandler | undefined {
  if (!Object.hasOwn(mutationHandlers, name)) return undefined;
  return mutationHandlers[name as keyof typeof mutationHandlers] as AnyHandler;
}

/**
 * The class half of the advisory lock key that serialises the runs of one `(client_id, mutation_id)`. The two-key form
 * has its own key space, apart from single-key locks such as pg-boss's.
 */
const MUTATION_LOCK_CLASS = 0x7075_7368; // "push"

const CONFLICT_MESSAGE = 'This client belongs to another person';

const rejected = (mutationId: string, rejection: MutationRejection): MutationResultEntry => ({
  mutation_id: mutationId,
  status: 'rejected',
  code: rejection.code,
  message: rejection.message,
  ...(rejection.details ? { details: rejection.details } : {}),
});

/**
 * `POST /api/sync/push` after the request checks (sync-protocol.md, "Batch semantics"): the mutations one by one, in
 * order, each in its own transaction that looks up, runs and stores its result.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Throws `NotFoundException` (not a member) or `ConflictException` (the client is another person's).
   *
   * `guard` (the issue API's claim of an `Idempotency-Key`) runs first in the transaction of each mutation, so what it
   * writes is kept only if the mutation's result is. Its `IdempotencyKeyReusedException` refuses the push.
   * `direct`: `MutationContext.direct`, set by the issue API.
   */
  async push(
    userId: string,
    request: PushRequest,
    guard?: (tx: Transaction) => Promise<void>,
    direct = false,
  ): Promise<MutationResultEntry[]> {
    const actor: Actor = { userId, workspaceId: request.workspace_id };
    await this.permissions.assertMember(this.database.db, actor);
    // Anyone else's result: the owners below the caller and above, each one a step into the index of
    // (client_id, user_id). A `<>` would read every result the client has stored (#608).
    const owned = (other: SQL) =>
      this.database.db
        .select({ userId: clientMutationResult.userId })
        .from(clientMutationResult)
        .where(and(eq(clientMutationResult.clientId, request.client_id), other))
        .orderBy(clientMutationResult.userId)
        .limit(1);
    const [foreign] = await unionAll(
      owned(lt(clientMutationResult.userId, userId)),
      owned(gt(clientMutationResult.userId, userId)),
    ).limit(1);
    if (foreign) throw new ConflictException(CONFLICT_MESSAGE);

    // One instant for the whole push, so a batch that crosses UTC midnight lays out its cycles on one day.
    const now = this.clock.now();
    const results: MutationResultEntry[] = [];
    for (const mutation of request.mutations) {
      try {
        results.push(
          await this.database.transaction(async (tx) => {
            await guard?.(tx);
            return this.once(tx, actor, request.client_id, mutation, now, direct);
          }),
        );
      } catch (error) {
        if (error instanceof ConflictException || error instanceof IdempotencyKeyReusedException) throw error;
        // Rolled back and not stored: the client sends it again. Later mutations are not run.
        this.logger.error({
          mutationId: mutation.mutation_id,
          name: mutation.name,
          error: errorForLog(error),
        });
        captureError(error, { source: 'sync_push' });
        results.push({
          mutation_id: mutation.mutation_id,
          status: 'error',
          code: 'internal_error',
          message: 'Something went wrong',
        });
        break;
      }
    }
    return results;
  }

  /** One mutation in its transaction: the stored result if there is one, else run it and store what it gave. */
  private async once(
    tx: Transaction,
    actor: Actor,
    clientId: string,
    mutation: MutationEnvelope,
    now: Date,
    direct: boolean,
  ): Promise<MutationResultEntry> {
    const { mutation_id: mutationId } = mutation;
    // Two pushes of the same mutation (a retry racing the original) run one after the other: the second waits here,
    // then finds the first one's result. The primary key would refuse a second result anyway.
    await tx.execute(
      sql`select pg_advisory_xact_lock(${MUTATION_LOCK_CLASS}::integer, hashtext(${clientId} || ':' || ${mutationId}))`,
    );
    const [stored] = await tx
      .select()
      .from(clientMutationResult)
      .where(and(eq(clientMutationResult.clientId, clientId), eq(clientMutationResult.mutationId, mutationId)));
    if (stored) {
      if (stored.userId !== actor.userId) throw new ConflictException(CONFLICT_MESSAGE);
      return mutationResultSchema.parse({ ...stored.result, mutation_id: mutationId, status: stored.outcome });
    }

    const entry = await this.run(tx, actor, clientId, mutation, now, direct);
    if (entry.status === 'error') throw new Error('A run never answers error');
    const { mutation_id: _, status, ...result } = entry;
    await tx.insert(clientMutationResult).values({
      clientId,
      mutationId,
      userId: actor.userId,
      name: mutation.name,
      outcome: status,
      result,
    });
    return entry;
  }

  /** The order of checks (sync-protocol.md): name, arguments, membership, then the handler's own checks. */
  private async run(
    tx: Transaction,
    actor: Actor,
    clientId: string,
    mutation: MutationEnvelope,
    now: Date,
    direct: boolean,
  ): Promise<MutationResultEntry> {
    const { mutation_id: mutationId, name } = mutation;
    const definition = mutationRegistry.get(name);
    const handler = handlerFor(name);
    if (!definition || !handler) {
      return rejected(mutationId, new MutationRejection('unknown_mutation', `Unknown mutation ${name}`));
    }
    const args = definition.args.safeParse(mutation.args);
    if (!args.success) {
      return rejected(
        mutationId,
        new MutationRejection('validation_failed', 'The arguments are not valid', {
          issues: toApiIssues(args.error.issues),
        }),
      );
    }
    try {
      // A savepoint: a rejection undoes the handler's writes, and the rejection is still stored in `tx`.
      const result = await tx.transaction(async (savepoint) => {
        await this.permissions.assertMember(savepoint, actor);
        const output = await handler(args.data, {
          tx: savepoint,
          actor,
          permissions: this.permissions,
          now,
          // A queued change is judged as the person saw things then: a snooze may have ended since.
          madeAt: new Date(Math.min(Date.parse(uuid7Timestamp(mutationId)), now.getTime())),
          direct,
          clientId,
        });
        // A result that doesn't match the registry is a bug: thrown, so nothing is stored.
        return definition.result.parse(output) as Record<string, unknown>;
      });
      return { mutation_id: mutationId, status: 'applied', result };
    } catch (error) {
      const rejection = toRejection(error);
      if (!rejection) throw error;
      return rejected(mutationId, rejection);
    }
  }
}
