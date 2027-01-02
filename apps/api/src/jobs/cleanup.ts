import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { SESSION_MAX_AGE_DAYS } from '@thrustq/shared';
import { and, asc, gt, inArray, type SQL, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { AttachmentStorage } from '../attachment/attachment-storage.js';
import { sweepUnlinkedAttachments } from '../attachment/links.js';
import { CONFIG, type Config } from '../config/config.js';
import { ended } from '../data-import/import-worker.js';
import { Database, type Db } from '../database/database.js';
import {
  apiToken,
  attachment,
  attachmentTrash,
  clientMutationResult,
  dueNotice,
  invitation,
  issueImport,
  notification,
  pageNotification,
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
/** #701: a file uploaded for an issue that was never made is deleted after a week. */
export const UNCLAIMED_ATTACHMENT_RETENTION_DAYS = 7;
/** #701: how old a note of unstored bytes is before they are removed: no upload takes this long. */
export const ATTACHMENT_TRASH_GRACE_MINUTES = 60;
/** Files removed from storage in one transaction, which holds their notes while the bucket answers. */
export const ATTACHMENT_TRASH_BATCH_SIZE = 20;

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
 * - workspaces whose deletion date has passed (#700), with everything in them (`workspace-purge.ts`),
 * - files uploaded over a week ago for an issue that was never made (#701),
 * - files on an issue that no text has linked to for 30 days after their upload (#776, `attachment/links.ts`),
 * - the stored bytes of deleted files and of uploads that never finished (#701),
 * - the token of an import (#57) past its time: the import ends as failed.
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
  unclaimedAttachments: {
    table: attachment,
    expired: sql`${attachment.issueId} is null and ${attachment.documentId} is null and ${attachment.createdAt} <= now() - make_interval(days => ${UNCLAIMED_ATTACHMENT_RETENTION_DAYS})`,
  },
} satisfies Record<string, { table: PgTable; expired: SQL }>;

export type CleanupResult = Record<
  | keyof typeof CLEANUP_TARGETS
  | 'unlinkedAttachments'
  | 'notifications'
  | 'workspaces'
  | 'attachmentFiles'
  | 'expiredImports',
  number
>;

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
  // Those of issues, then those of documents and initiatives (#810).
  for (const entity of ['notification', 'page_notification'] as const) {
    const table = entity === 'notification' ? notification : pageNotification;
    for (let batch = 0; batch < maxBatches && !signal?.aborted; batch++) {
      const count = await db.transaction(async (tx) => {
        const expired = await tx
          .select({ id: table.id })
          .from(table)
          // A snoozed one counts its age from when it came back (#704).
          .where(
            sql`${table.createdAt} <= now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})
              and (${table.snoozedUntil} is null
                or ${table.snoozedUntil} <= now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS}))`,
          )
          .orderBy(asc(table.id))
          .limit(batchSize)
          .for('update', { skipLocked: true });
        if (expired.length === 0) return 0;
        const ids = expired.map((row) => row.id);
        if (entity === 'notification') {
          const removed = await tx.delete(notification).where(inArray(notification.id, ids)).returning();
          await changes.delete(tx, entity, removed);
          return removed.length;
        }
        const removed = await tx.delete(pageNotification).where(inArray(pageNotification.id, ids)).returning();
        await changes.delete(tx, entity, removed);
        return removed.length;
      });
      deleted += count;
      if (count < batchSize) break;
    }
  }
  return deleted;
}

/**
 * Ends every import whose token has had its time (an owner who left the preview, a job that died): the token goes, so
 * none stays stored longer than it may (docs/guides/import-in-app.md#tokens). Returns how many ended.
 */
export async function expireImports(db: Db): Promise<number> {
  const rows = await db
    .update(issueImport)
    .set({ ...ended('failed'), errorCode: 'expired' })
    .where(sql`${issueImport.tokenExpiresAt} <= now() and ${issueImport.tokenEncrypted} is not null`)
    .returning({ id: issueImport.id });
  return rows.length;
}

/**
 * Removes the bytes that `attachment_trash` notes (#701): those of deleted files at once, those of uploads that never
 * finished after `ATTACHMENT_TRASH_GRACE_MINUTES`. A note goes only once its bytes are gone, so a bucket that is down
 * delays the removal and loses nothing. Notes of a bucket that is no longer configured stay.
 */
export async function removeTrashedFiles(
  db: Db,
  storage: AttachmentStorage,
  { batchSize = ATTACHMENT_TRASH_BATCH_SIZE, maxBatches = CLEANUP_MAX_BATCHES, signal, logger }: CleanupOptions = {},
): Promise<number> {
  const reachable = (['database', 's3'] as const).filter((kind) => storage.find(kind) !== null);
  let removed = 0;
  let failed = 0;
  // A note whose bytes can't be removed stays; the run goes on past it.
  let after: string | null = null;
  for (let batch = 0; batch < maxBatches && !signal?.aborted; batch++) {
    const { taken, gone } = await db.transaction(async (tx) => {
      const notes = await tx
        .select({ id: attachmentTrash.id, storage: attachmentTrash.storage })
        .from(attachmentTrash)
        .where(
          and(
            inArray(attachmentTrash.storage, reachable),
            after === null ? undefined : gt(attachmentTrash.id, after),
            sql`${attachmentTrash.createdAt} <= now() - make_interval(mins => ${ATTACHMENT_TRASH_GRACE_MINUTES})`,
          ),
        )
        .orderBy(asc(attachmentTrash.id))
        .limit(batchSize)
        .for('update', { skipLocked: true });
      const done: string[] = [];
      for (const note of notes) {
        try {
          await storage.store(note.storage).delete(note.id);
          done.push(note.id);
        } catch (error) {
          logger?.warn(`Removing the file ${note.id} failed: ${error instanceof Error ? error.message : error}`);
        }
      }
      if (done.length > 0) await tx.delete(attachmentTrash).where(inArray(attachmentTrash.id, done));
      after = notes.at(-1)?.id ?? after;
      return { taken: notes.length, gone: done.length };
    });
    removed += gone;
    failed += taken - gone;
    // Nothing of a whole batch could be removed: the bucket is down, and the rest waits for a later run.
    if (taken < batchSize || gone === 0) break;
  }
  if (failed > 0) logger?.error(`${failed} stored files could not be removed, and stay noted for the next run`);
  return removed;
}

export interface CleanupOptions {
  readonly batchSize?: number;
  readonly maxBatches?: number;
  /** Stops between batches: the run timed out or the API is stopping. */
  readonly signal?: AbortSignal;
  /** Says which workspace could not be removed. */
  readonly logger?: Logger;
  /** Where attached files are. Without it their bytes are left for a run that has it. */
  readonly storage?: AttachmentStorage;
}

/** One cleanup run. Idempotent: a second run right after deletes nothing more. */
export async function cleanUp(db: Db, options: CleanupOptions = {}): Promise<CleanupResult> {
  const result = {} as CleanupResult;
  for (const [name, { table, expired }] of Object.entries(CLEANUP_TARGETS)) {
    result[name as keyof typeof CLEANUP_TARGETS] = await deleteInBatches(db, table, expired, options);
  }
  result.unlinkedAttachments = await sweepUnlinkedAttachments(db);
  result.expiredImports = await expireImports(db);
  result.notifications = await deleteExpiredNotifications(db, options);
  result.workspaces = await purgeDueWorkspaces(db, options);
  // Last, so that what the steps above deleted goes in this run.
  result.attachmentFiles = options.storage ? await removeTrashedFiles(db, options.storage, options) : 0;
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
    private readonly storage: AttachmentStorage,
  ) {}

  onModuleInit() {
    this.jobs.register(cleanupJob, async (_payload, { signal }) => void (await this.run(signal)), {
      cron: this.config.CLEANUP_CRON,
      timeZone: this.config.CLEANUP_TIME_ZONE,
    });
  }

  async run(signal?: AbortSignal): Promise<CleanupResult> {
    return cleanUp(this.database.db, { signal, logger: this.logger, storage: this.storage });
  }
}

@Module({ providers: [Cleanup, AttachmentStorage], exports: [Cleanup] })
export class CleanupModule {}
