import { NotFoundException } from '@nestjs/common';
import { CYCLE_DATES_MAX_DAYS_AHEAD, daysBetween, utcDate } from '@thrustq/shared';
import { and, desc, eq, lt } from 'drizzle-orm';
import { cycle, team } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockVisibleTeam } from './checks.js';
import {
  cycleSettingsOf,
  endCycleEarly,
  keepCyclesLaidOut,
  layoutCycles,
  moveCyclesAfter,
  moveUnfinishedIssues,
  removeEmptyUpcomingCycles,
} from './cycle-layout.js';

/** Issues moved by one statement of `cycle.end`; a team with more has it run again in the same transaction. */
const END_BATCH_SIZE = 500;

// The cycle mutations (docs/product/cycles.md, data-model.md "Named mutations": owners only, online).

/**
 * `team.set_cycle_settings`. Checks: the team visible (step 3), the actor an owner (step 4). A key left out keeps its
 * value, and setting everything to what it is, is a no-op that writes nothing (decision 15). Otherwise the settings and
 * `cycle_settings_by` are written, then:
 *
 * - cycles turned on: `layoutCycles`, which creates the current cycle and the next two.
 * - on and changed: `keepCyclesLaidOut`. A new length or start day applies from the next cycle that has not started; on a
 *   day between two cycles the planned ones keep their dates and only missing ones are added.
 * - cycles turned off: `removeEmptyUpcomingCycles`. The current and past cycles, and upcoming ones with issues, stay.
 * - settings changed while cycles are off: stored for when they are turned on.
 *
 * The team row is locked by `lockVisibleTeam`, so numbers and layout are decided one request at a time.
 */
export const teamSetCycleSettings: MutationHandler<'team.set_cycle_settings'> = async (args, context) => {
  const { tx, actor, now } = context;
  await lockVisibleTeam(context, args.team_id);
  const [current] = await tx.select().from(team).where(eq(team.id, args.team_id));
  if (!current) throw new NotFoundException();

  const next = {
    cyclesEnabled: args.cycles_enabled ?? current.cyclesEnabled,
    cycleLengthWeeks: args.cycle_length_weeks ?? current.cycleLengthWeeks,
    cycleStartWeekday: args.cycle_start_weekday ?? current.cycleStartWeekday,
  };
  const unchanged =
    next.cyclesEnabled === current.cyclesEnabled &&
    next.cycleLengthWeeks === current.cycleLengthWeeks &&
    next.cycleStartWeekday === current.cycleStartWeekday;
  if (unchanged) return {};

  await tx
    .update(team)
    .set({ ...next, cycleSettingsBy: actor.userId })
    .where(eq(team.id, args.team_id));

  const today = utcDate(now);
  if (next.cyclesEnabled) {
    const layout = current.cyclesEnabled ? keepCyclesLaidOut : layoutCycles;
    await layout(
      tx,
      { workspaceId: actor.workspaceId, teamId: args.team_id },
      cycleSettingsOf({ ...current, ...next }),
      today,
    );
  } else if (current.cyclesEnabled) {
    await removeEmptyUpcomingCycles(tx, args.team_id, today);
  }
  // After the cycles: the change writer takes the workspace's counter, and a cycle removed above may be locked by a
  // `favorite.add` that takes the counter too.
  await changes.upsert(tx, 'team', args.team_id);
  return {};
};

/**
 * `team.set_cycle_options`: the cooldown and auto-add, checked and locked like `team.set_cycle_settings`. A new
 * cooldown applies like a new length, from the next cycle that has not started.
 */
export const teamSetCycleOptions: MutationHandler<'team.set_cycle_options'> = async (args, context) => {
  const { tx, actor, now } = context;
  await lockVisibleTeam(context, args.team_id);
  const [current] = await tx.select().from(team).where(eq(team.id, args.team_id));
  if (!current) throw new NotFoundException();

  const next = {
    cycleCooldownWeeks: args.cooldown_weeks ?? current.cycleCooldownWeeks,
    cycleAutoAdd: args.auto_add ?? current.cycleAutoAdd,
  };
  const newCooldown = next.cycleCooldownWeeks !== current.cycleCooldownWeeks;
  if (!newCooldown && next.cycleAutoAdd === current.cycleAutoAdd) return {};

  await tx
    .update(team)
    .set({ ...next, cycleSettingsBy: actor.userId })
    .where(eq(team.id, args.team_id));
  await changes.upsert(tx, 'team', args.team_id);
  if (newCooldown && current.cyclesEnabled) {
    await keepCyclesLaidOut(
      tx,
      { workspaceId: actor.workspaceId, teamId: args.team_id },
      cycleSettingsOf({ ...current, ...next }),
      utcDate(now),
    );
  }
  return {};
};

/**
 * The cycle and its team, the team row locked: the checks every `cycle.*` mutation makes. A cycle of a team the person
 * can't see is `not_found`, as is one that doesn't exist; then the actor an owner.
 */
async function lockOwnedCycle(context: MutationContext, cycleId: string) {
  const { tx, actor } = context;
  // `team_id` never changes, so reading it before the lock is safe; the row itself is read again under the lock.
  const [found] = await tx
    .select({ teamId: cycle.teamId })
    .from(cycle)
    .where(and(eq(cycle.id, cycleId), eq(cycle.workspaceId, actor.workspaceId)));
  if (!found) throw new NotFoundException();
  await lockVisibleTeam(context, found.teamId);
  const [current] = await tx.select().from(cycle).where(eq(cycle.id, cycleId));
  const [owner] = await tx.select().from(team).where(eq(team.id, found.teamId));
  if (!current || !owner) throw new NotFoundException();
  return { current, team: owner };
}

/** `cycle.rename`. `name: null` removes the name. The same name is a no-op. */
export const cycleRename: MutationHandler<'cycle.rename'> = async ({ cycle_id, name }, context) => {
  const { current } = await lockOwnedCycle(context, cycle_id);
  if (current.name === name) return {};
  await context.tx.update(cycle).set({ name }).where(eq(cycle.id, cycle_id));
  await changes.upsert(context.tx, 'cycle', cycle_id);
  return {};
};

/** `cycle.set_description`, of any cycle, over ones too. The same text is a no-op. */
export const cycleSetDescription: MutationHandler<'cycle.set_description'> = async (
  { cycle_id, description },
  context,
) => {
  const { current } = await lockOwnedCycle(context, cycle_id);
  if (current.description === description) return {};
  await context.tx.update(cycle).set({ description }).where(eq(cycle.id, cycle_id));
  await changes.upsert(context.tx, 'cycle', cycle_id);
  return {};
};

/**
 * `cycle.set_dates`: new dates for a cycle that has not started, of a team with cycles on. It stays a cycle that has not
 * started, and stays after the one before it; the ones after it move along (`moveCyclesAfter`). Anything else is
 * `invalid_cycle`. The dates it has are a no-op.
 */
export const cycleSetDates: MutationHandler<'cycle.set_dates'> = async (args, context) => {
  const { tx, now } = context;
  const { current, team: owner } = await lockOwnedCycle(context, args.cycle_id);
  const today = utcDate(now);
  if (!owner.cyclesEnabled || current.startsOn <= today) {
    throw new MutationRejection('invalid_cycle', 'Only a cycle that has not started can get new dates');
  }
  if (current.startsOn === args.starts_on && current.endsOn === args.ends_on) return {};
  if (args.starts_on <= today) throw new MutationRejection('invalid_cycle', 'The first day must be after today');
  if (daysBetween(today, args.starts_on) > CYCLE_DATES_MAX_DAYS_AHEAD) {
    throw new MutationRejection('invalid_cycle', 'The first day is more than two years ahead');
  }
  const [previous] = await tx
    .select({ endsOn: cycle.endsOn })
    .from(cycle)
    .where(and(eq(cycle.teamId, current.teamId), lt(cycle.number, current.number)))
    .orderBy(desc(cycle.number))
    .limit(1);
  if (previous && args.starts_on <= previous.endsOn) {
    throw new MutationRejection('invalid_cycle', 'The cycle would overlap the one before it');
  }

  await tx
    .update(cycle)
    .set({ startsOn: args.starts_on, endsOn: args.ends_on, datesManual: true })
    .where(eq(cycle.id, args.cycle_id));
  await changes.upsert(tx, 'cycle', args.cycle_id);
  await moveCyclesAfter(tx, current.teamId, { number: current.number, endsOn: args.ends_on }, cycleSettingsOf(owner));
  return {};
};

/**
 * `cycle.end`: the running cycle of a team with cycles on ends early (`endCycleEarly`), and its unfinished issues move
 * on at once, as the cycle job moves them, with the person as the entry's actor. On its first day, or for a cycle that
 * is not running, `invalid_cycle`.
 */
export const cycleEnd: MutationHandler<'cycle.end'> = async ({ cycle_id }, context) => {
  const { tx, actor, now } = context;
  const { current, team: owner } = await lockOwnedCycle(context, cycle_id);
  const today = utcDate(now);
  if (!owner.cyclesEnabled || current.startsOn > today || current.endsOn < today) {
    throw new MutationRejection('invalid_cycle', 'Only the running cycle can be ended');
  }
  if (current.startsOn === today) {
    throw new MutationRejection('invalid_cycle', "A cycle can't be ended on its first day");
  }

  const where = { workspaceId: actor.workspaceId, teamId: current.teamId };
  await endCycleEarly(tx, where, cycleSettingsOf(owner), current, today);
  let moved: number;
  do {
    moved = await moveUnfinishedIssues(tx, current.teamId, today, actor.userId, END_BATCH_SIZE);
  } while (moved === END_BATCH_SIZE);
  return {};
};
