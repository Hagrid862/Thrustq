import { type IssueStatus, TEAM_STATUSES_MAX, workflowStatusSchema } from '@thrustq/shared';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { issue, teamStatus } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockVisibleTeam } from './checks.js';
import { lockTeamTemplates, moveTemplateStatus } from './issue-template.js';

// The statuses of a team (docs/product/statuses.md): owners only, online. Every mutation takes the team row first
// (`lockVisibleTeam`), so names, the count, the order and the last status of a category are decided one at a time.

const notFound = () => new MutationRejection('not_found', 'Not found');
const nameTaken = () => new MutationRejection('status_name_taken', 'The team has a status with this name');

/** The team's statuses of one category, in their order. */
const inCategory = (tx: Transaction, teamId: string, category: IssueStatus) =>
  tx
    .select()
    .from(teamStatus)
    .where(and(eq(teamStatus.teamId, teamId), eq(teamStatus.category, category)))
    .orderBy(asc(teamStatus.position), asc(teamStatus.id));

async function isNameTaken(tx: Transaction, teamId: string, name: string, exceptId: string): Promise<boolean> {
  const [other] = await tx
    .select({ id: teamStatus.id })
    .from(teamStatus)
    .where(
      and(eq(teamStatus.teamId, teamId), sql`lower(${teamStatus.name}) = lower(${name})`, ne(teamStatus.id, exceptId)),
    );
  return other !== undefined;
}

/**
 * The status with its team locked and checked: the team visible (`not_found`, the answer of a status that does not
 * exist), then the actor an owner.
 */
async function lockStatus(context: MutationContext, id: string) {
  const { tx, actor } = context;
  const where = and(eq(teamStatus.id, id), eq(teamStatus.workspaceId, actor.workspaceId));
  const [found] = await tx.select({ teamId: teamStatus.teamId }).from(teamStatus).where(where);
  if (!found) throw notFound();
  await lockVisibleTeam(context, found.teamId);
  const [row] = await tx.select().from(teamStatus).where(where);
  if (!row) throw notFound();
  return row;
}

/** `team_status.create`. The new status goes after the others of its category, so the default one stays first. */
export const teamStatusCreate: MutationHandler<'team_status.create'> = async (args, context) => {
  const { tx, actor } = context;
  const { id, team_id: teamId, category, name } = args;
  await lockVisibleTeam(context, teamId);
  const [taken] = await tx.select({ id: teamStatus.id }).from(teamStatus).where(eq(teamStatus.id, id));
  if (taken) throw new MutationRejection('id_conflict', 'This id is already in use');
  if (await isNameTaken(tx, teamId, name, id)) throw nameTaken();
  const all = await tx
    .select({ category: teamStatus.category, position: teamStatus.position })
    .from(teamStatus)
    .where(eq(teamStatus.teamId, teamId));
  // Without the `triage` and `duplicate` statuses, which every team has beside its own.
  if (all.filter((row) => workflowStatusSchema.safeParse(row.category).success).length >= TEAM_STATUSES_MAX) {
    throw new MutationRejection('validation_failed', `A team has at most ${TEAM_STATUSES_MAX} statuses`);
  }
  const position = Math.max(-1, ...all.filter((row) => row.category === category).map((row) => row.position)) + 1;
  const created = await tx
    .insert(teamStatus)
    .values({ id, workspaceId: actor.workspaceId, teamId, category, name, color: args.color ?? null, position })
    .onConflictDoNothing()
    .returning({ id: teamStatus.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');
  await changes.upsert(tx, 'team_status', id);
  return {};
};

/** `team_status.update`: the name, the color, or both. What it already is, is a no-op. */
export const teamStatusUpdate: MutationHandler<'team_status.update'> = async ({ id, name, color }, context) => {
  const { tx } = context;
  const current = await lockStatus(context, id);
  const next = { name: name ?? current.name, color: color === undefined ? current.color : color };
  if (next.name === current.name && next.color === current.color) return {};
  if (await isNameTaken(tx, current.teamId, next.name, id)) throw nameTaken();
  await tx.update(teamStatus).set(next).where(eq(teamStatus.id, id));
  await changes.upsert(tx, 'team_status', id);
  return {};
};

/**
 * `team_status.delete`. Its issues move to another status of the same category, so no issue changes its `status` and
 * no Activity is written; their `updated_at` stays, or the move would restart the auto-close and auto-archive clocks.
 * The last status of a category stays (`last_status`): automations and older clients write categories.
 */
export const teamStatusDelete: MutationHandler<'team_status.delete'> = async ({ id, move_to_id }, context) => {
  const { tx } = context;
  const current = await lockStatus(context, id);
  const others = (await inCategory(tx, current.teamId, current.category)).filter((row) => row.id !== id);
  const [first] = others;
  if (!first) throw new MutationRejection('last_status', 'A category keeps at least one status');
  const target = move_to_id === undefined ? first : others.find((row) => row.id === move_to_id);
  if (!target) {
    throw new MutationRejection('validation_failed', 'Issues can only move to another status of the same category');
  }
  // The templates first, then the status: the order `issue_template.*` takes them in.
  await lockTeamTemplates(tx, current.teamId);
  // Waits for a writer that is putting an issue on this status, and keeps a new one off until the commit.
  await tx.select({ id: teamStatus.id }).from(teamStatus).where(eq(teamStatus.id, id)).for('update');
  const moved = await tx
    .update(issue)
    .set({ statusId: target.id, updatedAt: sql`${issue.updatedAt}` })
    .where(eq(issue.statusId, id))
    .returning({ id: issue.id, deletedAt: issue.deletedAt });
  // Read again: a template saved while this waited for the status may preset it.
  const preset = await moveTemplateStatus(tx, await lockTeamTemplates(tx, current.teamId), id, target.id);
  const deleted = await tx.delete(teamStatus).where(eq(teamStatus.id, id)).returning();
  await changes.upsert(
    tx,
    'issue',
    // An issue in the trash is on no device.
    moved.filter((row) => row.deletedAt === null).map((row) => row.id),
  );
  if (preset.length > 0) await changes.upsert(tx, 'issue_template', preset);
  await changes.delete(tx, 'team_status', deleted);
  return {};
};

/** `team_status.reorder`: the order of one category. An id that isn't there any more is left out. */
export const teamStatusReorder: MutationHandler<'team_status.reorder'> = async (
  { team_id: teamId, category, ids },
  context,
) => {
  const { tx } = context;
  await lockVisibleTeam(context, teamId);
  const current = await inCategory(tx, teamId, category);
  const byId = new Map(current.map((row) => [row.id, row]));
  const named = ids.flatMap((id) => byId.get(id) ?? []);
  const ordered = [...named, ...current.filter((row) => !ids.includes(row.id))];
  const changed: string[] = [];
  for (const [position, row] of ordered.entries()) {
    if (row.position === position) continue;
    await tx.update(teamStatus).set({ position }).where(eq(teamStatus.id, row.id));
    changed.push(row.id);
  }
  if (changed.length > 0) await changes.upsert(tx, 'team_status', changed);
  return {};
};
