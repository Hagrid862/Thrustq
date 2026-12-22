import { NotFoundException } from '@nestjs/common';
import { utcDate } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import { cycle, team } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationHandler } from '../mutation.js';
import { lockVisibleTeam } from './checks.js';
import { keepCyclesLaidOut, layoutCycles, removeEmptyUpcomingCycles } from './cycle-layout.js';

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
  await changes.upsert(tx, 'team', args.team_id);

  const today = utcDate(now);
  if (next.cyclesEnabled) {
    const layout = current.cyclesEnabled ? keepCyclesLaidOut : layoutCycles;
    await layout(
      tx,
      { workspaceId: actor.workspaceId, teamId: args.team_id },
      { lengthWeeks: next.cycleLengthWeeks, startWeekday: next.cycleStartWeekday },
      today,
    );
  } else if (current.cyclesEnabled) {
    await removeEmptyUpcomingCycles(tx, args.team_id, today);
  }
  return {};
};

/**
 * `cycle.rename`. Checks: the cycle's team visible (a cycle of a team the person can't see is `not_found`, as is one
 * that doesn't exist), then the actor an owner. `name: null` removes the name. The same name is a no-op.
 */
export const cycleRename: MutationHandler<'cycle.rename'> = async ({ cycle_id, name }, context) => {
  const { tx, actor } = context;
  // `team_id` never changes, so reading it before the lock is safe; the row itself is read again under the lock.
  const [found] = await tx
    .select({ teamId: cycle.teamId })
    .from(cycle)
    .where(and(eq(cycle.id, cycle_id), eq(cycle.workspaceId, actor.workspaceId)));
  if (!found) throw new NotFoundException();
  await lockVisibleTeam(context, found.teamId);
  const [current] = await tx.select({ name: cycle.name }).from(cycle).where(eq(cycle.id, cycle_id));
  if (!current) throw new NotFoundException();
  if (current.name === name) return {};
  await tx.update(cycle).set({ name }).where(eq(cycle.id, cycle_id));
  await changes.upsert(tx, 'cycle', cycle_id);
  return {};
};
