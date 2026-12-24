import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { SESSION_MAX_AGE_DAYS } from '@thrustq/shared';
import { asc, inArray, type SQL, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { CONFIG, type Config } from '../config/config.js';
import { Database, type Db } from '../database/database.js';
import {
  apiToken,
  clientMutationResult,
  dueNotice,
  invitation,
  notification,
  session,
  signInRequest,
  webhookDelivery,
} from '../database/schema.js';
import { changes } from '../sync/change-writer.js';
import { purgeDueWorkspaces } from '../workspace/workspace-purge.js';
import { defineJob } from './job.js';
import { Jobs } from './jobs.js';

/** Rows deleted by one statement. Each batch commits on its own, so no lock is held for long. */
export const CLEANUP_BATCH_SIZE = 1000;
/** Batches per table and run. What is left waits for the next run, so one run can't go on for long. */
export const CLEANUP_MAX_BATCHES = 100;
/** How long an expired or revoked API token stays after that, so the list of tokens can still show what happened. */
export const API_TOKEN_RETENTION_DAYS = 30;
/** data-model.md, `client_mutation_result`: kept 30 days. */
export const MUTATION_RESULT_RETENTION_DAYS = 30;
/** P10: a notification is deleted 90 days after it was made, read or not. */
export const NOTIFICATION_RETENTION_DAYS = 90;
/** #527: an entry of a webhook's delivery log is deleted 30 days after it was made, whatever became of it. */
export const WEBHOOK_DELIVERY_RETENTION_DAYS = 30;

/** The scheduled cleanup of expired rows (data-model.md, Deletion). No payload: each run looks at the clock. */
export const cleanupJob = defineJob({
  name: 'maintenance.cleanup',
  payload: z.strictObject({}),
  retry: { limit: 2, delaySeconds: 60, backoff: true },
  timeoutSeconds: 15 * 60,
  // Two runs at once would only race for the same rows.
  concurrency: 'singleton',
});

/**
 * What the cleanup removes, by data-model.md (Deletion and Retention): nothing else.
 * - sign-in requests past `expires_at` (used or not),
 * - sessions past `expires_at` or older than 90 days (a revoked session stays until then),
 * - invitations past `expires_at` that were not accepted (a revoked one goes with its expiry; an accepted one stays,
 *   as the record of who joined through whom),
 * - API tokens expired or revoked more than 30 days ago,
 * - client mutation results older than 30 days,
 * - webhook delivery log entries older than 30 days (#527),
 * - notifications older than 90 days (P10), each with a `delete` change, so a client that holds one drops it,
 * - records of sent due date notices older than 90 days (#704),
 * - workspaces whose deletion date has passed (#700), with everything in them (`workspace-purge.ts`).
 * Rate limit counters are deleted by the rate limiter, and the change log is kept for the whole MVP.
 */
export const CLEANUP_TARGETS = {
  signInRequests: { table: signInRequest, expired: sql`${signInRequest.expiresAt} <= now()` },
  invitations: {
    table: invitation,
    expired: sql`${invitation.expiresAt} <= now() and ${invitation.acceptedAt} is null`,
  },
  sessions: {
    table: session,
    expired: sql`${session.expiresAt} <= now() or ${session.createdAt} <= now() - make_interval(days => ${SESSION_MAX_AGE_DAYS})`,
  },
  apiTokens: {
    table: apiToken,
    expired: sql`${apiToken.expiresAt} <= now() - make_interval(days => ${API_TOKEN_RETENTION_DAYS}) or ${apiToken.revokedAt} <= now() - make_interval(days => ${API_TOKEN_RETENTION_DAYS})`,
  },
  mutationResults: {
    table: clientMutationResult,
    expired: sql`${clientMutationResult.createdAt} <= now() - make_interval(days => ${MUTATION_RESULT_RETENTION_DAYS})`,
  },
  webhookDeliveries: {
    table: webhookDelivery,
    expired: sql`${webhookDelivery.createdAt} <= now() - make_interval(days => ${WEBHOOK_DELIVERY_RETENTION_DAYS})`,
  },
  // Not before the notification it stands for is gone too (#704).
  dueNotices: {
    table: dueNotice,
    expired: sql`${dueNotice.createdAt} <= now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})`,
  },
} satisfies Record<string, { table: PgTable; expired: SQL }>;

export type CleanupResult = Record<keyof typeof CLEANUP_TARGETS | 'notifications' | 'workspaces', number>;

/**
 * Deletes rows matching `expired` in batches of `batchSize`, each its own statement. Rows another transaction holds
 * are skipped (the next run gets them), so the cleanup never waits on a sign-in or a request. Returns how many went.
 */
export async function deleteInBatches(
  db: Db,
  table: PgTable,
  expired: SQL,
  { batchSize = CLEANUP_BATCH_SIZE, maxBatches = CLEANUP_MAX_BATCHES, signal }: CleanupOptions = {},
): Promise<number> {
  let deleted = 0;
  for (let batch = 0; batch < maxBatches && !signal?.aborted; batch++) {
    const result = await db.execute(sql`
      delete from ${table} where ctid = any(array(
        select ctid from ${table} where ${expired} limit ${batchSize} for update skip locked
      ))`);
    const count = result.rowCount ?? 0;
    deleted += count;
    if (count < batchSize) break;
  }
  return deleted;
}

/**
 * Deletes the notifications older than `NOTIFICATION_RETENTION_DAYS` (P10), in batches that each commit on their own.
 * Unlike the tables above a notification is synced, so the delete is written to the change log in the same
 * transaction (`changes.delete`): a client that holds the row gets a `delete` and drops it, instead of keeping it for
 * ever. Rows another transaction holds (a person marking one as read) are skipped and go in the next run. Unlike
 * the other targets a batch does wait for the workspace's change counter,
 * which the change writer takes last, as everywhere, and holds to the end of that one batch. A push that holds the
 * counter and waits for a row the cleanup holds can deadlock with it: Postgres aborts one of the two, and the job
 * retries (pg-boss), so the run is delayed, never wrong.
 */
export async function deleteExpiredNotifications(
  db: Db,
  { batchSize = CLEANUP_BATCH_SIZE, maxBatches = CLEANUP_MAX_BATCHES, signal }: CleanupOptions = {},
): Promise<number> {
  let deleted = 0;
  for (let batch = 0; batch < maxBatches && !signal?.aborted; batch++) {
    const count = await db.transaction(async (tx) => {
      const expired = await tx
        .select({ id: notification.id })
        .from(notification)
        // A snoozed one counts its age from when it came back (#704).
        .where(
          sql`${notification.createdAt} <= now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})
            and (${notification.snoozedUntil} is null
              or ${notification.snoozedUntil} <= now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS}))`,
        )
        .orderBy(asc(notification.id))
        .limit(batchSize)
        .for('update', { skipLocked: true });
      if (expired.length === 0) return 0;
      const removed = await tx
        .delete(notification)
        .where(
          inArray(
            notification.id,
            expired.map((row) => row.id),
          ),
        )
        .returning();
      await changes.delete(tx, 'notification', removed);
      return removed.length;
    });
    deleted += count;
    if (count < batchSize) break;
  }
  return deleted;
}

export interface CleanupOptions {
  readonly batchSize?: number;
  readonly maxBatches?: number;
  /** Stops between batches: the run timed out or the API is stopping. */
  readonly signal?: AbortSignal;
  /** Says which workspace could not be removed. */
  readonly logger?: Logger;
}

/** One cleanup run. Idempotent: a second run right after deletes nothing more. */
export async function cleanUp(db: Db, options: CleanupOptions = {}): Promise<CleanupResult> {
  const result = {} as CleanupResult;
  for (const [name, { table, expired }] of Object.entries(CLEANUP_TARGETS)) {
    result[name as keyof typeof CLEANUP_TARGETS] = await deleteInBatches(db, table, expired, options);
  }
  result.notifications = await deleteExpiredNotifications(db, options);
  result.workspaces = await purgeDueWorkspaces(db, options);
  return result;
}

/** Registers the cleanup and its schedule (CLEANUP_CRON in CLEANUP_TIME_ZONE). */
@Injectable()
export class Cleanup implements OnModuleInit {
  private readonly logger = new Logger(Cleanup.name);

  constructor(
    private readonly jobs: Jobs,
    private readonly database: Database,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  onModuleInit() {
    this.jobs.register(cleanupJob, async (_payload, { signal }) => void (await this.run(signal)), {
      cron: this.config.CLEANUP_CRON,
      timeZone: this.config.CLEANUP_TIME_ZONE,
    });
  }

  async run(signal?: AbortSignal): Promise<CleanupResult> {
    return cleanUp(this.database.db, { signal, logger: this.logger });
  }
}

@Module({ providers: [Cleanup], exports: [Cleanup] })
export class CleanupModule {}
