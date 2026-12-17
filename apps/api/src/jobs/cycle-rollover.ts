import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { utcDate } from '@thrustq/shared';
import { and, asc, eq, gte, inArray, isNull, lt, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { CLOCK, type Clock, ClockModule } from '../common/clock.js';
import { Database, type Db } from '../database/database.js';
import { activityEvent, cycle, issue, project, team } from '../database/schema.js';
import { changes } from '../sync/change-writer.js';
import { addUpcomingCycles, layoutCycles } from '../sync/handlers/cycle-layout.js';
import { defineJob } from './job.js';
import { Jobs } from './jobs.js';

/** Issues moved by one transaction. A team with more waits for the next transaction of the same run. */
export const CYCLE_ROLLOVER_BATCH_SIZE = 500;
/** Once an hour, at minute 7: not on the hour, when the cleanup runs. Cycles end on whole days in UTC, so a run is at most an hour late. */
export const CYCLE_ROLLOVER_CRON = '7 * * * *';

/** The scheduled creation and rollover of team cycles (P1, P3). No payload: each run looks at the clock. */
export const cycleRolloverJob = defineJob({
  name: 'cycle.rollover',
  payload: z.strictObject({}),
  retry: { limit: 2, delaySeconds: 60, backoff: true },
  timeoutSeconds: 15 * 60,
  // Two runs at once would only wait for each other's team lock.
  concurrency: 'singleton',
});

/** What one run did. */
export interface CycleRolloverResult {
  /** Teams with cycles on that the run looked at. */
  teams: number;
  /** Cycles created or laid out again (`layoutCycles`). */
  cyclesWritten: number;
  /** Issues moved to the running cycle, each with one `cycle_rollover` entry. */
  issuesMoved: number;
  /** Teams whose ended cycles still hold issues the run could not move: no owner is recorded for the settings. */
  teamsWithoutActor: number;
}

export interface CycleRolloverOptions {
  readonly batchSize?: number;
  /** Stops between transactions: the run timed out or the API is stopping. */
  readonly signal?: AbortSignal;
  readonly logger?: Pick<Logger, 'warn' | 'error'>;
}

interface TeamBatch {
  cyclesWritten: number;
  issuesMoved: number;
  /** More issues are left for a next transaction. */
  more: boolean;
  /** Cycles are off, or the team is gone: nothing more to do. */
  noActor?: boolean;
}

/**
 * One transaction for one team: lock the team, bring its cycles to "the current cycle and the next two" (`layoutCycles`,
 * which writes nothing when everything is in place), then move up to `batchSize` issues of its ended cycles that are
 * not Done or Canceled to the running cycle.
 *
 * Where they go: the first cycle that has not ended, which is P3's "next cycle". Usually that is the running one; on a day
 * that belongs to no cycle (open point 1 of cycles.md) it is the next to start, and the planned cycles are not moved.
 * After downtime several cycles can be over: the issues of all of them go there in one step and one entry each, as if
 * the job had run on time and the issue had not been touched in between. A team with cycles on has such a cycle: if none
 * is left, `layoutCycles` makes the current one.
 *
 * Lock order: the team row first (`for no key update`, as `lockVisibleTeam` and `layoutCycles` require). When cycles are
 * made, the change writer takes the workspace's change counter then, before the issues are locked; that cannot deadlock
 * with a person's push, which takes the counter last after locking the issue, because the issues here are taken with
 * `for update skip locked`: one that another transaction holds is left for the next run, so the job never waits for a
 * person editing it. The issues' own changes then take the counter again, the same one the transaction already holds.
 *
 * What it leaves alone: issues of archived projects (read-only, like every change to them), and a team with cycles off
 * (its past cycles stay as they are). It writes no notification (decision 51): a job is nobody's action.
 */
async function rollOverBatch(db: Db, teamId: string, today: string, batchSize: number): Promise<TeamBatch> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(team).where(eq(team.id, teamId)).for('no key update');
    if (!row?.cyclesEnabled) return { cyclesWritten: 0, issuesMoved: 0, more: false };

    const settings = { lengthWeeks: row.cycleLengthWeeks, startWeekday: row.cycleStartWeekday };
    const where = { workspaceId: row.workspaceId, teamId };
    const own = await tx
      .select({ startsOn: cycle.startsOn, endsOn: cycle.endsOn })
      .from(cycle)
      .where(eq(cycle.teamId, teamId));
    const running = own.some((cycleRow) => cycleRow.startsOn <= today && cycleRow.endsOn >= today);
    const planned = own.some((cycleRow) => cycleRow.startsOn > today);
    // A day that belongs to no cycle, with cycles planned after it (a start day was changed, open point 1 of cycles.md):
    // `layoutCycles` would turn the next planned cycle into that day's own and move its dates, so only top up.
    const written =
      !running && planned
        ? await addUpcomingCycles(tx, where, settings, today)
        : await layoutCycles(tx, where, settings, today);

    // The first cycle that has not ended: the running one, or in a gap the next to start. P3's "next cycle".
    const [target] = await tx
      .select({ id: cycle.id })
      .from(cycle)
      .where(and(eq(cycle.teamId, teamId), gte(cycle.endsOn, today)))
      .orderBy(asc(cycle.startsOn))
      .limit(1);
    // The actor of the entries is the owner who last changed the settings (P3). A team that has cycles on has one.
    const actorId = row.cycleSettingsBy;
    if (!target || !actorId) {
      return { cyclesWritten: written.length, issuesMoved: 0, more: false, noActor: !actorId };
    }

    const stale = await tx
      .select({ id: issue.id, cycleId: issue.cycleId })
      .from(issue)
      .innerJoin(cycle, eq(cycle.id, issue.cycleId))
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(
        and(
          eq(cycle.teamId, teamId),
          lt(cycle.endsOn, today),
          notInArray(issue.status, ['done', 'canceled']),
          isNull(project.archivedAt),
        ),
      )
      .orderBy(asc(issue.id))
      .limit(batchSize)
      .for('update', { of: issue, skipLocked: true });
    if (stale.length === 0) return { cyclesWritten: written.length, issuesMoved: 0, more: false };

    const ids = stale.map((moved) => moved.id);
    await tx.update(issue).set({ cycleId: target.id }).where(inArray(issue.id, ids));
    const events = await tx
      .insert(activityEvent)
      .values(
        stale.map((moved) => ({
          issueId: moved.id,
          actorId,
          kind: 'cycle_rollover' as const,
          data: { from: moved.cycleId, to: target.id },
        })),
      )
      .returning({ id: activityEvent.id });
    await changes.upsert(tx, 'issue', ids);
    await changes.upsert(
      tx,
      'activity_event',
      events.map((event) => event.id),
    );
    return { cyclesWritten: written.length, issuesMoved: ids.length, more: ids.length === batchSize };
  });
}

/**
 * One run of the cycle job (P1, P3, docs/product/cycles.md): for every team with cycles on, create the missing cycles
 * (the current one and the next two) and move the issues of the cycles that ended, and are not Done or Canceled, to
 * the running cycle, each through the change writer with a `cycle_rollover` Activity entry.
 *
 * `today` is a UTC date (`YYYY-MM-DD`), so a test fixes the day. Idempotent: a second run on the same day finds
 * everything in place and writes nothing, and a run after downtime catches up on every cycle that ended meanwhile.
 * Every team has its own transactions, so one team that fails doesn't hold back the others: the failure is logged and
 * the run ends by throwing, which makes pg-boss retry it (the teams that were done find nothing to do).
 */
export async function rollOverCycles(
  db: Db,
  today: string,
  { batchSize = CYCLE_ROLLOVER_BATCH_SIZE, signal, logger }: CycleRolloverOptions = {},
): Promise<CycleRolloverResult> {
  const teams = await db.select({ id: team.id }).from(team).where(eq(team.cyclesEnabled, true)).orderBy(asc(team.id));
  const result: CycleRolloverResult = { teams: teams.length, cyclesWritten: 0, issuesMoved: 0, teamsWithoutActor: 0 };
  const failed: string[] = [];
  for (const { id: teamId } of teams) {
    try {
      for (let more = true; more && !signal?.aborted; ) {
        const batch = await rollOverBatch(db, teamId, today, batchSize);
        result.cyclesWritten += batch.cyclesWritten;
        result.issuesMoved += batch.issuesMoved;
        if (batch.noActor) {
          result.teamsWithoutActor++;
          logger?.warn(`Team ${teamId} has cycles on but no cycle_settings_by: its ended cycles are not rolled over`);
        }
        more = batch.more;
      }
    } catch (error) {
      failed.push(teamId);
      logger?.error(`Cycle rollover failed for team ${teamId}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (failed.length > 0) throw new Error(`Cycle rollover failed for ${failed.length} of ${teams.length} teams`);
  return result;
}

/** Registers the cycle job and its schedule (`CYCLE_ROLLOVER_CRON`, UTC). */
@Injectable()
export class CycleRollover implements OnModuleInit {
  private readonly logger = new Logger(CycleRollover.name);

  constructor(
    private readonly jobs: Jobs,
    private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit() {
    this.jobs.register(cycleRolloverJob, async (_payload, { signal }) => void (await this.run(signal)), {
      cron: CYCLE_ROLLOVER_CRON,
      timeZone: 'UTC',
    });
  }

  async run(signal?: AbortSignal): Promise<CycleRolloverResult> {
    return rollOverCycles(this.database.db, utcDate(this.clock.now()), { signal, logger: this.logger });
  }
}

@Module({ imports: [ClockModule], providers: [CycleRollover], exports: [CycleRollover] })
export class CycleRolloverModule {}
