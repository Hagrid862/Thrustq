import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { type SavedView, savedView } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationHandler, MutationRejection } from '../mutation.js';

// Saved views (#128; data-model.md "saved_view", sync-protocol.md "Saved views"): personal, in the user scope, so a
// view is visible only to the person who made it. Nobody else can read, change or delete one, and a view of someone
// else's looks exactly like one that doesn't exist (`not_found`). They write no Activity: a view is not issue data.
//
// A view keeps working when its project or team is lost: nothing here checks the project or the team after the
// create, and the change of a view has no project column, so the pull still delivers it. The client matches the
// issues it can see, which for a lost project is none.

/**
 * The person's own view, row-locked. `not_found` for a view that doesn't exist, belongs to another person, or is in
 * another workspace: the same answer for all three, so an id says nothing about other people's views.
 */
async function lockOwnView(
  { tx, actor }: { tx: Transaction; actor: { userId: string; workspaceId: string } },
  savedViewId: string,
): Promise<SavedView> {
  const [row] = await tx
    .select()
    .from(savedView)
    .where(
      and(
        eq(savedView.id, savedViewId),
        eq(savedView.userId, actor.userId),
        eq(savedView.workspaceId, actor.workspaceId),
      ),
    )
    .for('update');
  if (!row) throw new MutationRejection('not_found', 'Not found');
  return row;
}

/** Key order doesn't matter for filters (`jsonb` reorders keys), so the no-op check compares them sorted. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * `saved_view.create` (offline). A view of a project or a team needs it visible (`not_found` otherwise, also for one
 * in another workspace); `my_issues` names none. The owner is the person, never an argument. An `id` in use, by
 * anyone, is `id_conflict`.
 */
export const savedViewCreate: MutationHandler<'saved_view.create'> = async (args, { tx, actor, permissions }) => {
  const { id, name, scope, filters, layout } = args;
  const projectId = args.scope === 'project' ? args.project_id : null;
  const teamId = args.scope === 'team' ? args.team_id : null;
  if (projectId) await permissions.assertCanSeeProject(tx, actor, projectId);
  if (teamId) await permissions.assertCanSeeTeam(tx, actor, teamId);

  const created = await tx
    .insert(savedView)
    .values({
      id,
      userId: actor.userId,
      workspaceId: actor.workspaceId,
      name,
      scope,
      projectId,
      teamId,
      filters,
      layout,
    })
    .onConflictDoNothing()
    .returning({ id: savedView.id });
  if (created.length === 0) throw new MutationRejection('id_conflict', 'This id is already in use');

  await changes.upsert(tx, 'saved_view', id);
  return {};
};

/**
 * `saved_view.update` (offline). Only the owner's own view (`not_found` for any other). Renames it, replaces its
 * filters, or changes its layout; the scope and the project or team never change. Values the view already has are a
 * no-op that writes no change.
 */
export const savedViewUpdate: MutationHandler<'saved_view.update'> = async (args, context) => {
  const { tx } = context;
  const current = await lockOwnView(context, args.saved_view_id);
  const next = {
    name: args.name ?? current.name,
    filters: args.filters ?? current.filters,
    layout: args.layout ?? current.layout,
  };
  if (
    next.name === current.name &&
    next.layout === current.layout &&
    canonical(next.filters) === canonical(current.filters)
  ) {
    return {};
  }

  await tx.update(savedView).set(next).where(eq(savedView.id, current.id));
  await changes.upsert(tx, 'saved_view', current.id);
  return {};
};

/** `saved_view.delete` (offline). Only the owner's own view (`not_found` for any other, or one already deleted). */
export const savedViewDelete: MutationHandler<'saved_view.delete'> = async (args, context) => {
  const { tx } = context;
  const current = await lockOwnView(context, args.saved_view_id);
  const removed = await tx.delete(savedView).where(eq(savedView.id, current.id)).returning();
  await changes.delete(tx, 'saved_view', removed);
  return {};
};
