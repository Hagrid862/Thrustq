import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { isClosedStatus, utcDate } from '@thrustq/shared';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CLOCK, type Clock, ClockModule } from '../common/clock.js';
import { Database, type Db, isAnyUuid, type Transaction } from '../database/database.js';
import { dueDateKey, dueNotice, issue, issueReminder, issueSubscription, project } from '../database/schema.js';
import { projectVisibleTo } from '../permission/visibility.js';
import { changes } from '../sync/change-writer.js';
import { candidates, createNotifications, recordNotifications } from '../sync/handlers/notify.js';
import { defineJob } from './job.js';
import { Jobs } from './jobs.js';

// The notifications no person causes: reminders that came due and due dates that are near or past (#704), snoozes that
// ended and SLAs at risk or breached (#708).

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

/** Snoozes ended and SLAs at risk or breached that one run tells of, of each. The rest are the next run's. */
export const TRIAGE_NOTICES_PER_RUN = 500;

export const triageNoticesJob = defineJob({
  name: 'notification.triage',
  payload: z.strictObject({}),
  retry: { limit: 0, delaySeconds: 60, backoff: false },
  timeoutSeconds: 50,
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

/**
 * The issue locked, if it still matches `due` once the lock is held, with what a notice needs. `null` when it was
 * changed meanwhile, is in the trash or is in an archived project.
 */
async function lockDueIssue(tx: Transaction, issueId: string, due: SQL | undefined) {
  const [row] = await tx
    .select({
      projectId: issue.projectId,
      workspaceId: project.workspaceId,
      snoozedBy: issue.snoozedBy,
      breachesAt: issue.slaBreachesAt,
    })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(and(eq(issue.id, issueId), isNull(issue.deletedAt), isNull(project.archivedAt), due))
    .for('no key update', { of: issue });
  return row ?? null;
}

/** The issues that match `due`, the longest due first. */
function dueForNotice(db: Db, due: SQL | undefined, by: typeof issue.snoozedUntil | typeof issue.slaBreachesAt) {
  return db
    .select({ id: issue.id })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(and(isNull(issue.deletedAt), isNull(issue.archivedAt), isNull(project.archivedAt), due))
    .orderBy(asc(by), asc(issue.id))
    .limit(TRIAGE_NOTICES_PER_RUN);
}

/**
 * Tells whoever snoozed an issue that it is back in the triage queue: a `reminder` with `{ snooze: true }`, once per
 * snooze. A comment or leaving triage ends a snooze early and tells nobody here. Returns how many snoozes ended.
 */
export async function noticeSnoozeEnds(db: Db, now: Date): Promise<number> {
  const due = and(eq(issue.status, 'triage'), isNotNull(issue.snoozedBy), lte(issue.snoozedUntil, now));
  let ended = 0;
  for (const { id: issueId } of await dueForNotice(db, due, issue.snoozedUntil)) {
    ended += await db.transaction(async (tx) => {
      const row = await lockDueIssue(tx, issueId, due);
      if (!row?.snoozedBy) return 0;
      await tx
        .update(issue)
        .set({ snoozedBy: null, updatedAt: sql`${issue.updatedAt}` })
        .where(eq(issue.id, issueId));
      const made = await createNotifications(
        { tx, actor: { userId: NOBODY, workspaceId: row.workspaceId } },
        {
          issueId,
          projectId: row.projectId,
          type: 'reminder',
          data: { snooze: true },
          to: { userId: row.snoozedBy },
          system: true,
        },
      );
      await recordNotifications(tx, made);
      return 1;
    });
  }
  return ended;
}

/**
 * Tells an issue's subscribers that its running SLA is at risk or breached: a `due_soon` with `{ sla }`, once per state
 * and deadline, so a new priority that moves the deadline may tell again. At risk as `slaRiskFrom` of the shared package
 * says it. Returns how many SLAs were told of.
 */
export async function noticeSlas(db: Db, now: Date): Promise<number> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const breached = sql`${issue.slaBreachesAt} <= ${at}`;
  const atRisk = sql`${issue.slaRiskNoticedFor} is distinct from ${issue.slaBreachesAt}
    and ${issue.slaBreachesAt} - least(interval '24 hours', (${issue.slaBreachesAt} - ${issue.slaStartedAt}) / 4) <= ${at}`;
  const due = and(
    isNull(issue.slaCompletedAt),
    sql`${issue.slaBreachNoticedFor} is distinct from ${issue.slaBreachesAt}`,
    // Nothing further off than a day is at risk: the index is read up to there.
    sql`${issue.slaBreachesAt} <= ${at} + interval '24 hours'`,
    or(breached, sql`(${atRisk})`),
  );
  let told = 0;
  for (const { id: issueId } of await dueForNotice(db, due, issue.slaBreachesAt)) {
    told += await db.transaction(async (tx) => {
      const row = await lockDueIssue(tx, issueId, due);
      if (!row?.breachesAt) return 0;
      const sla = row.breachesAt <= now ? 'breached' : 'at_risk';
      // The column, not the value read: a `Date` loses the microseconds, and the next run would tell again.
      const noticed = sql`${issue.slaBreachesAt}`;
      await tx
        .update(issue)
        .set({
          ...(sla === 'breached' ? { slaBreachNoticedFor: noticed } : { slaRiskNoticedFor: noticed }),
          updatedAt: sql`${issue.updatedAt}`,
        })
        .where(eq(issue.id, issueId));
      const made = await createNotifications(
        { tx, actor: { userId: NOBODY, workspaceId: row.workspaceId } },
        { issueId, projectId: row.projectId, type: 'due_soon', data: { sla }, system: true },
      );
      await recordNotifications(tx, made);
      return 1;
    });
  }
  return told;
}

/** Registers the three jobs and their schedules. */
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
    this.jobs.register(
      triageNoticesJob,
      async () => {
        const now = this.clock.now();
        const ended = await noticeSnoozeEnds(this.database.db, now);
        const slas = await noticeSlas(this.database.db, now);
        if (ended + slas > 0) this.logger.log(`Told of ${ended} ended snoozes and ${slas} SLAs`);
      },
      { cron: REMINDERS_CRON, timeZone: 'UTC' },
    );
  }
}

@Module({ imports: [ClockModule], providers: [InboxNotices], exports: [InboxNotices] })
export class InboxNoticesModule {}
