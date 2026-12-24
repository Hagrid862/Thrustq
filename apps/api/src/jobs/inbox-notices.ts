import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { isClosedStatus, utcDate } from '@thrustq/shared';
import { and, asc, eq, gt, inArray, isNull, lte, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CLOCK, type Clock, ClockModule } from '../common/clock.js';
import { Database, type Db, isAnyUuid } from '../database/database.js';
import { dueDateKey, dueNotice, issue, issueReminder, issueSubscription, project } from '../database/schema.js';
import { projectVisibleTo } from '../permission/visibility.js';
import { changes } from '../sync/change-writer.js';
import { candidates, createNotifications, recordNotifications } from '../sync/handlers/notify.js';
import { defineJob } from './job.js';
import { Jobs } from './jobs.js';

// The notifications no person causes (#704): reminders that came due and due dates that are near or past.

/** Reminders are asked for at a minute, so they are looked for every minute. */
export const REMINDERS_CRON = '* * * * *';
/** Due dates are whole days in UTC: once an hour is soon enough. Not at minute 0 or 7, where other jobs run. */
export const DUE_DATES_CRON = '37 * * * *';
/** Reminders one run delivers. The rest are the next run's, a minute later. */
export const REMINDERS_PER_RUN = 500;
/** How long after a due date passed its overdue notice is still made: covers an outage, floods nothing at the start. */
export const OVERDUE_WINDOW_DAYS = 3;

export const remindersJob = defineJob({
  name: 'notification.reminders',
  payload: z.strictObject({}),
  retry: { limit: 0, delaySeconds: 60, backoff: false },
  timeoutSeconds: 50,
  concurrency: 'singleton',
});

export const dueDatesJob = defineJob({
  name: 'notification.due-dates',
  payload: z.strictObject({}),
  retry: { limit: 2, delaySeconds: 60, backoff: true },
  timeoutSeconds: 15 * 60,
  concurrency: 'singleton',
});

/** A job is nobody's action: `actor_id` of each row is its recipient (`system`), so this id is never written. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/** `date` (`YYYY-MM-DD`) plus `days`. */
function addDays(date: string, days: number): string {
  return utcDate(new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000));
}

/**
 * Turns the reminders that are due into `reminder` notifications and removes them, one transaction per workspace.
 * A person who no longer sees the issue gets none: the reminder goes all the same. One about an issue in the trash
 * waits, and fires if the issue is restored. Returns how many were removed.
 */
export async function deliverReminders(db: Db, now: Date): Promise<number> {
  const due = await db
    .select({ id: issueReminder.id, issueId: issueReminder.issueId, workspaceId: issueReminder.workspaceId })
    .from(issueReminder)
    .innerJoin(issue, eq(issue.id, issueReminder.issueId))
    .where(and(lte(issueReminder.remindAt, now), isNull(issue.deletedAt)))
    .orderBy(asc(issueReminder.remindAt))
    .limit(REMINDERS_PER_RUN);
  let delivered = 0;
  for (const workspaceId of new Set(due.map((row) => row.workspaceId))) {
    const rows = due.filter((row) => row.workspaceId === workspaceId);
    delivered += await db.transaction(async (tx) => {
      // The issues first, as `issue.set_reminder` and `issue.move` lock them.
      const issues = await tx
        .select({ id: issue.id, projectId: issue.projectId })
        .from(issue)
        .where(
          and(
            isAnyUuid(
              issue.id,
              rows.map((row) => row.issueId),
            ),
            isNull(issue.deletedAt),
          ),
        )
        .orderBy(asc(issue.id))
        .for('share');
      if (issues.length === 0) return 0;
      // Read again: one may have been moved to a later time or removed since.
      const claimed = await tx
        .delete(issueReminder)
        .where(
          and(
            inArray(
              issueReminder.id,
              rows.map((row) => row.id),
            ),
            inArray(
              issueReminder.issueId,
              issues.map((row) => row.id),
            ),
            lte(issueReminder.remindAt, now),
          ),
        )
        .returning();
      if (claimed.length === 0) return 0;
      const made: string[] = [];
      for (const { id: issueId, projectId } of issues) {
        const userIds = claimed.filter((row) => row.issueId === issueId).map((row) => row.userId);
        if (userIds.length === 0) continue;
        made.push(
          ...(await createNotifications(
            { tx, actor: { userId: NOBODY, workspaceId } },
            { issueId, projectId, type: 'reminder', to: { userIds }, system: true },
          )),
        );
      }
      await changes.delete(tx, 'issue_reminder', claimed);
      await recordNotifications(tx, made);
      return claimed.length;
    });
  }
  return delivered;
}

/** Open issues of live projects whose due date is from `OVERDUE_WINDOW_DAYS` ago to tomorrow, after `afterId`. */
function dueIssues(db: Db, today: string, afterId: string) {
  const key = dueDateKey(issue.dueDate, 'infinity');
  return db
    .select({ id: issue.id })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        sql`${key} between ${addDays(today, -OVERDUE_WINDOW_DAYS)}::date and ${addDays(today, 1)}::date`,
        notInArray(issue.status, ['done', 'canceled', 'duplicate']),
        isNull(project.archivedAt),
        isNull(issue.archivedAt),
        isNull(issue.deletedAt),
        gt(issue.id, afterId),
      ),
    )
    .orderBy(asc(issue.id))
    .limit(500);
}

/** Tells the subscribers of one issue about its due date, each once per date and kind. Returns how many were told. */
async function noticeIssue(db: Db, issueId: string, today: string): Promise<number> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        projectId: issue.projectId,
        workspaceId: project.workspaceId,
        dueDate: issue.dueDate,
        status: issue.status,
      })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(and(eq(issue.id, issueId), isNull(issue.archivedAt), isNull(issue.deletedAt)))
      .for('share', { of: issue });
    // The date or the status may have changed since the list was read.
    if (!row?.dueDate || isClosedStatus(row.status)) return 0;
    if (row.dueDate < addDays(today, -OVERDUE_WINDOW_DAYS) || row.dueDate > addDays(today, 1)) return 0;
    const overdue = row.dueDate < today;
    const noticed = await tx.execute<{ user_id: string }>(sql`
      insert into ${dueNotice} (user_id, issue_id, due_date, kind)
      select c.user_id, ${issueId}::uuid, ${row.dueDate}::date, ${overdue ? 'overdue' : 'soon'}
      from (${candidates({ issueId })}) as c
      where ${projectVisibleTo(sql`c.user_id`, sql`${row.projectId}::uuid`)}
        and not exists (
          select 1 from ${issueSubscription} as s
          where s.user_id = c.user_id and s.issue_id = ${issueId}::uuid and not s.subscribed)
      on conflict do nothing
      returning user_id`);
    const userIds = noticed.rows.map((entry) => entry.user_id);
    if (userIds.length === 0) return 0;
    const made = await createNotifications(
      { tx, actor: { userId: NOBODY, workspaceId: row.workspaceId } },
      {
        issueId,
        projectId: row.projectId,
        type: 'due_soon',
        data: { due_date: row.dueDate, overdue },
        to: { userIds },
        system: true,
      },
    );
    await recordNotifications(tx, made);
    return userIds.length;
  });
}

/** One run over the due dates, as of `today` (UTC). Idempotent. */
export async function noticeDueDates(db: Db, today: string, signal?: AbortSignal): Promise<number> {
  let told = 0;
  let afterId = NOBODY;
  while (!signal?.aborted) {
    const rows = await dueIssues(db, today, afterId);
    if (rows.length === 0) break;
    for (const { id } of rows) {
      if (signal?.aborted) break;
      told += await noticeIssue(db, id, today);
      afterId = id;
    }
  }
  return told;
}

/** Registers the two jobs and their schedules. */
@Injectable()
export class InboxNotices implements OnModuleInit {
  private readonly logger = new Logger(InboxNotices.name);

  constructor(
    private readonly jobs: Jobs,
    private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit() {
    this.jobs.register(
      remindersJob,
      async () => {
        const delivered = await deliverReminders(this.database.db, this.clock.now());
        if (delivered > 0) this.logger.log(`Delivered ${delivered} reminders`);
      },
      { cron: REMINDERS_CRON, timeZone: 'UTC' },
    );
    this.jobs.register(
      dueDatesJob,
      async (_payload, { signal }) => {
        const told = await noticeDueDates(this.database.db, utcDate(this.clock.now()), signal);
        if (told > 0) this.logger.log(`Made ${told} due date notices`);
      },
      { cron: DUE_DATES_CRON, timeZone: 'UTC' },
    );
  }
}

@Module({ imports: [ClockModule], providers: [InboxNotices], exports: [InboxNotices] })
export class InboxNoticesModule {}
