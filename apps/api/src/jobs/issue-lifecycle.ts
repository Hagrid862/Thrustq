import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { ISSUE_TRASH_DAYS } from '@thrustq/shared';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { CLOCK, type Clock, ClockModule } from '../common/clock.js';
import { Database, type Db, isAnyUuid, type Transaction } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  comment,
  dueNotice,
  issue,
  issueAlias,
  issueGitLink,
  issueRelation,
  issueReminder,
  issueSubscription,
  notification,
  project,
  reaction,
  team,
  teamStatus,
  writeTime,
} from '../database/schema.js';
import { purgeDocuments } from '../document/document-purge.js';
import { changes } from '../sync/change-writer.js';
import { dropFavoritesOf } from '../sync/handlers/favorite.js';
import { statusDetailsOf } from '../sync/handlers/status.js';
import { defineJob } from './job.js';
import { Jobs } from './jobs.js';

// The scheduled part of the issue lifecycle (docs/product/issue-lifecycle.md): auto-close and auto-archive for the
// teams that turned them on, and the purge of the trash, documents (#710) included.

/** Issues one transaction closes, archives or purges. The rest waits for the next transaction of the same run. */
export const LIFECYCLE_BATCH_SIZE = 200;
/** Once an hour, at minute 23: apart from the cleanup (:00) and the cycles (:07). */
export const ISSUE_LIFECYCLE_CRON = '23 * * * *';

export const issueLifecycleJob = defineJob({
  name: 'issue.lifecycle',
  payload: z.strictObject({}),
  retry: { limit: 2, delaySeconds: 60, backoff: true },
  timeoutSeconds: 15 * 60,
  concurrency: 'singleton',
});

/** What one run did. */
export interface IssueLifecycleResult {
  closed: number;
  archived: number;
  purged: number;
}

export interface IssueLifecycleOptions {
  readonly batchSize?: number;
  /** Stops between transactions: the run timed out or the API is stopping. */
  readonly signal?: AbortSignal;
  readonly logger?: Pick<Logger, 'error'>;
}

const CLOSED = ['done', 'canceled', 'duplicate'] as const;
/** What auto-close leaves: closed issues, and the ones nobody has triaged yet. */
const KEPT_OPEN_BY_CLOSE = [...CLOSED, 'triage'] as const;

/** Nobody has touched the issue for `months`: not its fields, nothing in its history, and no linked commit or PR. */
function untouched(now: Date, months: number): SQL | undefined {
  const cutoff = sql`(${now.toISOString()}::timestamptz - make_interval(months => ${months}))`;
  return and(
    lt(issue.updatedAt, cutoff),
    sql`not exists (select 1 from ${activityEvent}
      where ${activityEvent.issueId} = ${issue.id} and ${activityEvent.createdAt} >= ${cutoff})`,
    // A push or a pull request that only links to the issue writes no Activity (docs/guides/github.md).
    sql`not exists (select 1 from ${issueGitLink}
      where ${issueGitLink.issueId} = ${issue.id} and ${issueGitLink.updatedAt} >= ${cutoff})`,
  );
}

const subIssue = alias(issue, 'sub_issue');

/** An issue with an open sub-issue stays: it is still being worked on. */
const noOpenSubIssue = sql`not exists (select 1 from ${issue} as ${sql.identifier('sub_issue')}
  where ${subIssue.parentId} = ${issue.id} and ${subIssue.deletedAt} is null
    and ${notInArray(subIssue.status, [...CLOSED])})`;

/** A pull request still to be merged is work under way, however old its link is. A related one says nothing. */
const noOpenPullRequest = sql`not exists (select 1 from ${issueGitLink}
  where ${issueGitLink.issueId} = ${issue.id} and ${issueGitLink.kind} = 'pull_request'
    and ${issueGitLink.relation} <> 'related' and ${notInArray(issueGitLink.state, ['closed', 'merged'])})`;

/** The issues of the team an automation may take, locked. One that a person is changing is left for the next run. */
function candidates(tx: Transaction, teamId: string, batchSize: number, where: SQL | undefined) {
  return tx
    .select({ id: issue.id, status: issue.status, statusId: issue.statusId })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        eq(project.teamId, teamId),
        isNull(project.archivedAt),
        isNull(issue.deletedAt),
        isNull(issue.archivedAt),
        where,
      ),
    )
    .orderBy(asc(issue.id))
    .limit(batchSize)
    .for('update', { of: issue, skipLocked: true });
}

/**
 * One transaction for one team and one automation. The Activity is written as the owner who last changed the settings,
 * with `reason: 'auto'`. A job is nobody's action, so no notification is written.
 */
async function automateBatch(
  db: Db,
  teamId: string,
  automation: 'close' | 'archive',
  now: Date,
  batchSize: number,
): Promise<number> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(team).where(eq(team.id, teamId)).for('no key update');
    const months = automation === 'close' ? row?.autoCloseMonths : row?.autoArchiveMonths;
    const actorId = row?.lifecycleSettingsBy;
    if (!months || !actorId) return 0;

    const found = await candidates(
      tx,
      teamId,
      batchSize,
      automation === 'close'
        ? and(
            notInArray(issue.status, [...KEPT_OPEN_BY_CLOSE]),
            untouched(now, months),
            noOpenSubIssue,
            noOpenPullRequest,
          )
        : and(inArray(issue.status, [...CLOSED]), untouched(now, months), noOpenSubIssue),
    );
    if (found.length === 0) return 0;
    const ids = found.map((taken) => taken.id);

    const updated = await tx
      .update(issue)
      .set(automation === 'close' ? { status: 'canceled' } : { archivedAt: now })
      .where(isAnyUuid(issue.id, ids))
      .returning({ id: issue.id, statusId: issue.statusId });
    const after = new Map(updated.map((entry) => [entry.id, entry.statusId]));
    // The team's statuses, read once: a close says which status the issue left and got.
    const statuses =
      automation === 'close'
        ? await tx
            .select({ id: teamStatus.id, name: teamStatus.name })
            .from(teamStatus)
            .where(eq(teamStatus.teamId, teamId))
        : [];
    const closed = (taken: (typeof found)[number]) => ({
      from: taken.status,
      to: 'canceled',
      ...statusDetailsOf(statuses, taken, { status: 'canceled', statusId: after.get(taken.id) ?? null }),
      reason: 'auto',
    });
    // Read once and bound to every row, as the cycle job does.
    const { rows: clock } = await tx.execute<{ at: string }>(sql`select ${writeTime}::text as at`);
    const createdAt = sql`${clock[0]?.at}`;
    const events = await tx
      .insert(activityEvent)
      .values(
        found.map((taken) => ({
          createdAt,
          issueId: taken.id,
          actorId,
          kind: automation === 'close' ? ('status_changed' as const) : ('archived' as const),
          data: automation === 'close' ? closed(taken) : { reason: 'auto' },
        })),
      )
      .returning({ id: activityEvent.id });
    await changes.upsert(tx, 'issue', ids);
    await changes.upsert(
      tx,
      'activity_event',
      events.map((event) => event.id),
    );
    return ids.length;
  });
}

/**
 * Up to `limit` issues that went to the trash before `cutoff`, in id order, locked. An issue of an archived project
 * stays: nothing of it changes, so nobody can restore it until the project is unarchived.
 */
async function lockExpired(tx: Transaction, cutoff: Date, where: SQL | undefined, limit: number): Promise<string[]> {
  const found = await tx
    .select({ id: issue.id })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(and(isNotNull(issue.deletedAt), lt(issue.deletedAt, cutoff), isNull(project.archivedAt), where))
    .orderBy(asc(issue.id))
    .limit(limit)
    .for('update', { of: issue, skipLocked: true });
  return found.map((row) => row.id);
}

/**
 * Removes the issues for good, with everything under them and everyone's favorites of them. No change is written for
 * what is under an issue: every local copy dropped those rows when it was deleted. A favorite is its person's own row,
 * still in their copy, so it gets a `delete`. The issue's numbers are not given out again (the project's counter).
 */
export async function removeIssues(tx: Transaction, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const events = tx.select({ id: activityEvent.id }).from(activityEvent).where(isAnyUuid(activityEvent.issueId, ids));
  await tx.delete(activityEventRef).where(inArray(activityEventRef.activityEventId, events));
  await tx.delete(activityEvent).where(isAnyUuid(activityEvent.issueId, ids));
  // Before the comments: a reaction points at its comment as well as at its issue.
  await tx.delete(reaction).where(isAnyUuid(reaction.issueId, ids));
  await tx.delete(comment).where(isAnyUuid(comment.issueId, ids));
  await tx.delete(assignmentMarker).where(isAnyUuid(assignmentMarker.issueId, ids));
  await tx.delete(notification).where(isAnyUuid(notification.issueId, ids));
  await tx.delete(issueSubscription).where(isAnyUuid(issueSubscription.issueId, ids));
  await tx.delete(issueReminder).where(isAnyUuid(issueReminder.issueId, ids));
  await tx.delete(dueNotice).where(isAnyUuid(dueNotice.issueId, ids));
  await tx
    .delete(issueRelation)
    .where(or(isAnyUuid(issueRelation.issueId, ids), isAnyUuid(issueRelation.relatedIssueId, ids)));
  await tx.delete(issueAlias).where(isAnyUuid(issueAlias.issueId, ids));
  // Restoring a sub-issue must not look for a parent that is gone. `updated_at` stays: nothing a person sees changes.
  await tx
    .update(issue)
    .set({ detachedParentId: null, updatedAt: sql`${issue.updatedAt}` })
    .where(isAnyUuid(issue.detachedParentId, ids));
  const favorites = await dropFavoritesOf(tx, 'issue', ids);
  // Labels, git links and the search's texts go with the row.
  await tx.delete(issue).where(isAnyUuid(issue.id, ids));
  // Last: the change writer's counter comes after every other lock.
  if (favorites.length > 0) await changes.delete(tx, 'favorite', favorites);
}

interface Purge {
  readonly purged: number;
  readonly failed: readonly { readonly issueId: string; readonly error: unknown }[];
}

/**
 * Removes the issues that went to the trash `ISSUE_TRASH_DAYS` ago, `batchSize` a transaction. A batch that fails is
 * taken again one issue a transaction, so an issue that can't be removed holds back no other.
 */
async function purgeTrash(db: Db, now: Date, batchSize: number, signal?: AbortSignal): Promise<Purge> {
  const cutoff = new Date(now.getTime() - ISSUE_TRASH_DAYS * 86_400_000);
  const failed: { issueId: string; error: unknown }[] = [];
  let purged = 0;
  let after: string | undefined;
  while (!signal?.aborted) {
    let ids: string[] = [];
    try {
      await db.transaction(async (tx) => {
        ids = await lockExpired(tx, cutoff, after ? gt(issue.id, after) : undefined, batchSize);
        await removeIssues(tx, ids);
      });
      purged += ids.length;
    } catch (error) {
      // The read itself failed: there is nothing to take one by one.
      if (ids.length === 0) throw error;
      for (const issueId of ids) {
        try {
          purged += await db.transaction(async (tx) => {
            // Read again: it may have been restored since.
            const still = await lockExpired(tx, cutoff, eq(issue.id, issueId), 1);
            await removeIssues(tx, still);
            return still.length;
          });
        } catch (one) {
          failed.push({ issueId, error: one });
        }
      }
    }
    if (ids.length < batchSize) break;
    after = ids.at(-1);
  }
  return { purged, failed };
}

/**
 * One run: every team with an automation on, then the trash. Idempotent. A team or an issue of the trash that fails
 * doesn't hold back the others: the run ends by throwing, which makes pg-boss retry it.
 */
export async function runIssueLifecycle(
  db: Db,
  now: Date,
  { batchSize = LIFECYCLE_BATCH_SIZE, signal, logger }: IssueLifecycleOptions = {},
): Promise<IssueLifecycleResult> {
  const result: IssueLifecycleResult = { closed: 0, archived: 0, purged: 0 };
  let failures = 0;
  const failed = (what: string, error: unknown) => {
    failures++;
    logger?.error(`Issue lifecycle failed (${what}): ${error instanceof Error ? error.message : error}`);
  };
  const inBatches = async (what: string, batch: () => Promise<number>): Promise<number> => {
    let total = 0;
    try {
      for (let done = batchSize; done === batchSize && !signal?.aborted; total += done) done = await batch();
    } catch (error) {
      failed(what, error);
    }
    return total;
  };

  const teams = await db
    .select({ id: team.id, close: team.autoCloseMonths, archive: team.autoArchiveMonths })
    .from(team)
    .where(or(isNotNull(team.autoCloseMonths), isNotNull(team.autoArchiveMonths)))
    .orderBy(asc(team.id));
  for (const { id, close, archive } of teams) {
    if (close) {
      result.closed += await inBatches(`auto-close of team ${id}`, () =>
        automateBatch(db, id, 'close', now, batchSize),
      );
    }
    if (archive) {
      result.archived += await inBatches(`auto-archive of team ${id}`, () =>
        automateBatch(db, id, 'archive', now, batchSize),
      );
    }
  }
  try {
    const purge = await purgeTrash(db, now, batchSize, signal);
    result.purged = purge.purged;
    for (const { issueId, error } of purge.failed) failed(`purge of issue ${issueId}`, error);
  } catch (error) {
    failed('purge', error);
  }
  try {
    await purgeDocuments(db, now, batchSize, signal);
  } catch (error) {
    failed('purge of documents', error);
  }
  if (failures > 0) throw new Error(`Issue lifecycle failed ${failures} times`);
  return result;
}

/** Registers the job and its schedule (`ISSUE_LIFECYCLE_CRON`, UTC). */
@Injectable()
export class IssueLifecycle implements OnModuleInit {
  private readonly logger = new Logger(IssueLifecycle.name);

  constructor(
    private readonly jobs: Jobs,
    private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit() {
    this.jobs.register(issueLifecycleJob, async (_payload, { signal }) => void (await this.run(signal)), {
      cron: ISSUE_LIFECYCLE_CRON,
      timeZone: 'UTC',
    });
  }

  async run(signal?: AbortSignal): Promise<IssueLifecycleResult> {
    return runIssueLifecycle(this.database.db, this.clock.now(), { signal, logger: this.logger });
  }
}

@Module({ imports: [ClockModule], providers: [IssueLifecycle], exports: [IssueLifecycle] })
export class IssueLifecycleModule {}
