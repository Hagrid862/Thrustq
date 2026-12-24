import { DASHBOARD_MAX_CHARTS, isWorkspaceAdmin } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import { type Dashboard, dashboard } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';

// Dashboards of Insights (#777, data-model.md "dashboard", all offline): personal until the creator shares one with a
// team. A personal one is in the user scope, so only its creator can name it. A shared one is in the team scope, so
// whoever sees the team receives it, and then only its creator may change it (`forbidden` for anybody else), as with a
// saved view. Which teams a person sees is the permission rule's business (`canSeeTeam`). The charts are the queries of
// chart addresses: every number is worked out on the device from what its reader can see, so sharing a dashboard shows
// nobody anything about issues they can't.

/**
 * A dashboard the person may name, row-locked: their own personal one, or one shared with a team they see. `not_found`
 * for one that doesn't exist, is in another workspace or is not theirs to receive: the same answer for all of them.
 */
async function lockVisible({ tx, actor, permissions }: MutationContext, dashboardId: string): Promise<Dashboard> {
  const [row] = await tx
    .select()
    .from(dashboard)
    .where(and(eq(dashboard.id, dashboardId), eq(dashboard.workspaceId, actor.workspaceId)))
    .for('update');
  const received =
    row !== undefined &&
    (row.sharedWithTeamId === null
      ? row.userId === actor.userId
      : await permissions.canSeeTeam(tx, actor, row.sharedWithTeamId));
  if (!row || !received) throw new MutationRejection('not_found', 'Not found');
  return row;
}

/** The person's own dashboard: one they may name (above), and then only its creator changes it. */
async function lockOwn(context: MutationContext, dashboardId: string): Promise<Dashboard> {
  const row = await lockVisible(context, dashboardId);
  if (row.userId !== context.actor.userId) {
    throw new MutationRejection('forbidden', 'Only its creator can change a dashboard');
  }
  return row;
}

async function save({ tx }: MutationContext, id: string, values: Partial<Pick<Dashboard, 'name' | 'charts'>>) {
  await tx.update(dashboard).set(values).where(eq(dashboard.id, id));
  await changes.upsert(tx, 'dashboard', id);
}

export const dashboardCreate: MutationHandler<'dashboard.create'> = async (args, { tx, actor }) => {
  const created = await tx
    .insert(dashboard)
    .values({
      id: args.id,
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      name: args.name,
      charts: args.charts,
    })
    .onConflictDoNothing({ target: dashboard.id })
    .returning({ id: dashboard.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await changes.upsert(tx, 'dashboard', args.id);
  return {};
};

export const dashboardRename: MutationHandler<'dashboard.rename'> = async (args, context) => {
  const current = await lockOwn(context, args.dashboard_id);
  if (current.name !== args.name) await save(context, current.id, { name: args.name });
  return {};
};

/** Adds one chart at the end. One it has is a no-op; a thirteenth is refused. */
export const dashboardAddChart: MutationHandler<'dashboard.add_chart'> = async (args, context) => {
  const current = await lockOwn(context, args.dashboard_id);
  if (current.charts.includes(args.chart)) return {};
  if (current.charts.length >= DASHBOARD_MAX_CHARTS) {
    throw new MutationRejection('validation_failed', 'This dashboard is full', {
      issues: [{ path: ['chart'], message: `A dashboard holds at most ${DASHBOARD_MAX_CHARTS} charts` }],
    });
  }
  await save(context, current.id, { charts: [...current.charts, args.chart] });
  return {};
};

export const dashboardRemoveChart: MutationHandler<'dashboard.remove_chart'> = async (args, context) => {
  const current = await lockOwn(context, args.dashboard_id);
  if (!current.charts.includes(args.chart)) return {};
  await save(context, current.id, { charts: current.charts.filter((chart) => chart !== args.chart) });
  return {};
};

/**
 * Shares with a team the person sees (`not_found` otherwise), moves it to another, or makes it personal again (`team_id:
 * null`). Leaving a team writes a `delete` in that team's scope first, so its people drop their copies.
 */
export const dashboardSetSharing: MutationHandler<'dashboard.set_sharing'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const current = await lockVisible(context, args.dashboard_id);
  if (args.team_id !== null) await permissions.assertCanSeeTeam(tx, actor, args.team_id);
  if (current.userId !== actor.userId) {
    throw new MutationRejection('forbidden', 'Only its creator can change a dashboard');
  }
  if (current.sharedWithTeamId === args.team_id) return {};

  await tx.update(dashboard).set({ sharedWithTeamId: args.team_id }).where(eq(dashboard.id, current.id));
  if (current.sharedWithTeamId !== null) await changes.delete(tx, 'dashboard', current);
  await changes.upsert(tx, 'dashboard', current.id);
  return {};
};

/**
 * The creator deletes their dashboard. An owner or admin of the workspace may delete a shared one they see whose creator
 * lost access to its team, which nobody else could.
 */
export const dashboardDelete: MutationHandler<'dashboard.delete'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const current = await lockVisible(context, args.dashboard_id);
  if (current.userId !== actor.userId) {
    const membership = await permissions.findMembership(tx, actor);
    const creator = { userId: current.userId, workspaceId: actor.workspaceId };
    const orphaned =
      isWorkspaceAdmin(membership?.role) &&
      current.sharedWithTeamId !== null &&
      !(await permissions.canSeeTeam(tx, creator, current.sharedWithTeamId));
    if (!orphaned) throw new MutationRejection('forbidden', 'Only its creator can delete a dashboard');
  }
  const removed = await tx.delete(dashboard).where(eq(dashboard.id, current.id)).returning();
  await changes.delete(tx, 'dashboard', removed);
  return {};
};
