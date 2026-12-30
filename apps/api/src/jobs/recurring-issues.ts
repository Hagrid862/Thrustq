import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { addDays, firstOccurrenceOnOrAfter, lastOccurrenceOnOrBefore, utcDate } from '@thrustq/shared';
import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CLOCK, type Clock, ClockModule } from '../common/clock.js';
import { Database, type Db, isAnyUuid, type Transaction } from '../database/database.js';
import { type IssueTemplate, issueTemplate, label, project, workspace } from '../database/schema.js';
import { PermissionModule } from '../permission/permission.module.js';
import { PermissionService } from '../permission/permission.service.js';
import { changes } from '../sync/change-writer.js';
import { issueCreate, lockNewLabels } from '../sync/handlers/issue.js';
import type { MutationContext } from '../sync/mutation.js';
import { defineJob } from './job.js';
import { Jobs } from './jobs.js';

/** Every quarter of an hour, so a schedule that starts today makes its issue soon after it is saved. */
export const RECURRING_ISSUES_CRON = '*/15 * * * *';

/** The issues of repeating templates (#703). No payload: each run looks at the clock. */
export const recurringIssuesJob = defineJob({
  name: 'template.recur',
  payload: z.strictObject({}),
  retry: { limit: 2, delaySeconds: 60, backoff: true },
  timeoutSeconds: 10 * 60,
  // Two runs at once would only wait for each other's locks.
  concurrency: 'singleton',
});

/** What one run did. */
export interface RecurringIssuesResult {
  /** Schedules that made their issue. */
  made: number;
  /** Schedules whose date passed without an issue: the project is archived, or nobody may make it any more. */
  skipped: number;
}

export interface RecurringIssuesOptions {
  /** Stops between transactions: the run timed out or the API is stopping. */
  readonly signal?: AbortSignal;
  readonly logger?: Pick<Logger, 'warn' | 'error'>;
}

async function newId(tx: Transaction): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`);
  const id = rows[0]?.id;
  if (!id) throw new Error('uuidv7() answered nothing');
  return id;
}

/**
 * The template's issue and its sub-issues, made as `actor` with the handler of `issue.create`, so a scheduled issue
 * is numbered, logged and notified like any other. Labels that are gone and assignees who can't see the project (any
 * more) are left out rather than refusing the whole issue.
 */
async function makeIssues(context: MutationContext, template: IssueTemplate, projectId: string, on: string) {
  const { tx, actor, permissions } = context;
  const assigneeIds = [template.assigneeId, ...template.subIssues.map((sub) => sub.assignee_id)].filter(
    (id): id is string => id !== null,
  );
  // Every membership is locked before the first issue takes the change counter, the order of the handlers.
  const members = await permissions.lockCurrentMembers(tx, actor.workspaceId, assigneeIds);
  const assignable = new Set<string>();
  for (const userId of members) {
    if (await permissions.canSeeProject(tx, { userId, workspaceId: actor.workspaceId }, projectId)) {
      assignable.add(userId);
    }
  }
  const wanted = [...template.labelIds, ...template.subIssues.flatMap((sub) => sub.label_ids)];
  const labels = new Set(
    wanted.length === 0
      ? []
      : (
          await tx
            .select({ id: label.id })
            .from(label)
            .where(and(eq(label.workspaceId, actor.workspaceId), isAnyUuid(label.id, wanted)))
        ).map((row) => row.id),
  );
  // Every label is locked before the first issue takes the change counter too. A sub-issue's label locked only after it
  // deadlocks with `label.update`, which holds the label while it waits for the counter.
  await lockNewLabels(context, [...labels]);
  const assignee = (id: string | null) => (id !== null && assignable.has(id) ? id : null);

  const parentId = await newId(tx);
  await issueCreate(
    {
      id: parentId,
      project_id: projectId,
      title: template.title || template.name,
      description: template.description,
      status: template.status ?? undefined,
      status_id: template.statusId ?? undefined,
      priority: template.priority ?? undefined,
      assignee_id: assignee(template.assigneeId),
      label_ids: template.labelIds.filter((id) => labels.has(id)),
      due_date: template.dueInDays === null ? null : addDays(on, template.dueInDays),
      // `issue.create` leaves out one the team's scale doesn't have (any more).
      estimate: template.estimate,
      // Nobody writes this text now: an ID in it would be related again on every run.
      references: false,
    },
    context,
  );
  for (const sub of template.subIssues) {
    await issueCreate(
      {
        id: await newId(tx),
        project_id: projectId,
        parent_id: parentId,
        title: sub.title,
        description: sub.description,
        status: sub.status ?? undefined,
        status_id: sub.status_id ?? undefined,
        priority: sub.priority ?? undefined,
        estimate: sub.estimate,
        assignee_id: assignee(sub.assignee_id),
        label_ids: sub.label_ids.filter((id) => labels.has(id)),
        references: false,
      },
      context,
    );
  }
}

/**
 * One transaction for one schedule: lock the project and then the template (the order of `issue_template.*`), check
 * that it is still due, make its issues and move `repeat_next` past today. The issues and the new date commit together,
 * so a run that dies, runs twice or runs beside another one never makes a date's issue twice.
 *
 * After downtime several dates can have passed: one issue is made, of the latest of them, not one for each.
 */
async function runSchedule(
  db: Db,
  permissions: PermissionService,
  templateId: string,
  now: Date,
): Promise<'made' | 'skipped' | 'not_due'> {
  const today = utcDate(now);
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ projectId: issueTemplate.projectId })
      .from(issueTemplate)
      .where(eq(issueTemplate.id, templateId));
    if (!found?.projectId) return 'not_due';
    const [home] = await tx.select().from(project).where(eq(project.id, found.projectId)).for('no key update');
    const [template] = await tx
      .select()
      .from(issueTemplate)
      .where(and(eq(issueTemplate.id, templateId), lte(issueTemplate.repeatNext, today)))
      .for('update');
    // Deleted, changed or run meanwhile. A template moved to another project is left to the next run.
    if (!home || !template || template.projectId !== home.id) return 'not_due';
    const { repeatUnit: unit, repeatEvery: every, repeatFrom: from, repeatNext: next, repeatBy } = template;
    if (unit === null || every === null || from === null || next === null || repeatBy === null) return 'not_due';

    const repeat = { unit, every, from };
    const actor = { userId: repeatBy, workspaceId: template.workspaceId };
    const [member] = await permissions.lockCurrentMembers(tx, actor.workspaceId, [actor.userId]);
    const allowed =
      home.archivedAt === null && member !== undefined && (await permissions.canSeeProject(tx, actor, home.id));
    if (allowed) {
      const on = lastOccurrenceOnOrBefore(repeat, today) ?? next;
      await makeIssues({ tx, actor, permissions, now, origin: 'schedule' }, template, home.id, on);
    }
    await tx
      .update(issueTemplate)
      .set({
        repeatNext: firstOccurrenceOnOrAfter(repeat, addDays(today, 1)),
        ...(allowed ? { repeatLast: today } : {}),
      })
      .where(eq(issueTemplate.id, template.id));
    await changes.upsert(tx, 'issue_template', template.id);
    return allowed ? 'made' : 'skipped';
  });
}

/**
 * One run: every schedule that is due today, a UTC date, or was due earlier. A workspace scheduled for deletion is
 * left alone. Each schedule has its own transaction, so one that fails doesn't hold back the others: the failure is
 * logged and the run ends by throwing, which makes pg-boss retry it.
 */
export async function makeRecurringIssues(
  db: Db,
  permissions: PermissionService,
  now: Date,
  { signal, logger }: RecurringIssuesOptions = {},
): Promise<RecurringIssuesResult> {
  const due = await db
    .select({ id: issueTemplate.id })
    .from(issueTemplate)
    .innerJoin(workspace, eq(workspace.id, issueTemplate.workspaceId))
    .where(and(lte(issueTemplate.repeatNext, utcDate(now)), isNull(workspace.deleteAfter)))
    .orderBy(asc(issueTemplate.id));
  const result: RecurringIssuesResult = { made: 0, skipped: 0 };
  let failed = 0;
  for (const { id } of due) {
    if (signal?.aborted) break;
    try {
      const outcome = await runSchedule(db, permissions, id, now);
      if (outcome === 'made') result.made++;
      if (outcome === 'skipped') {
        result.skipped++;
        logger?.warn(`Template ${id}: no issue made, its project is archived or its author can't see it`);
      }
    } catch (error) {
      failed++;
      logger?.error(`Recurring issue failed for template ${id}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (failed > 0) throw new Error(`Recurring issues failed for ${failed} of ${due.length} templates`);
  return result;
}

/** Registers the job and its schedule (`RECURRING_ISSUES_CRON`, UTC). */
@Injectable()
export class RecurringIssues implements OnModuleInit {
  private readonly logger = new Logger(RecurringIssues.name);

  constructor(
    private readonly jobs: Jobs,
    private readonly database: Database,
    private readonly permissions: PermissionService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit() {
    this.jobs.register(recurringIssuesJob, async (_payload, { signal }) => void (await this.run(signal)), {
      cron: RECURRING_ISSUES_CRON,
      timeZone: 'UTC',
    });
  }

  async run(signal?: AbortSignal): Promise<RecurringIssuesResult> {
    return makeRecurringIssues(this.database.db, this.permissions, this.clock.now(), { signal, logger: this.logger });
  }
}

@Module({ imports: [ClockModule, PermissionModule], providers: [RecurringIssues], exports: [RecurringIssues] })
export class RecurringIssuesModule {}
