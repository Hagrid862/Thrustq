import { isWorkspaceAdmin } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { project, type SavedView, savedView } from '../../database/schema.js';
import type { PermissionService } from '../../permission/permission.service.js';
import { changes } from '../change-writer.js';
import { type MutationHandler, MutationRejection } from '../mutation.js';
import { dropFavoritesOf } from './favorite.js';

// Saved views (#128, #444; data-model.md "saved_view", sync-protocol.md "Saved views"): personal until the creator shares
// one with a team (P5). A personal view is in the user scope, so only its creator can read, change or delete it, and a
// view of anybody else's looks exactly like one that doesn't exist (`not_found`). A shared view is in the team scope (and
// its project's, for a view of a project), so everybody who receives it can name it, and then only its creator may
// change, share or delete it: `forbidden` for anybody else. They write no Activity: a view is not issue data.
//
// Access to the view's project or team is read at each mutation. A personal view keeps working when it is lost: nobody
// else holds it, its change has no project column, so the pull still delivers it, and it matches the issues the person
// can see, which is none. Only sharing it needs the access back. A shared view goes from the creator's copy with their
// access, and then they can't name it (`not_found`); an owner of the workspace may delete such a view, which nobody else
// could.

interface Context {
  tx: Transaction;
  actor: { userId: string; workspaceId: string };
  permissions: PermissionService;
}

/** Whether `actor` has access to the project or team the view is of, and to the team it is shared with. */
async function hasAccessTo({ tx, permissions }: Context, actor: Context['actor'], view: SavedView): Promise<boolean> {
  for (const teamId of [view.teamId, view.sharedWithTeamId]) {
    if (teamId !== null && !(await permissions.canSeeTeam(tx, actor, teamId))) return false;
  }
  return view.projectId === null || (await permissions.canSeeProject(tx, actor, view.projectId));
}

/**
 * A view the person may name, row-locked: their own personal one, or one shared with a team they see (and with the
 * project they see, for a view of a project): what they receive. `not_found` for a view that doesn't exist, is in
 * another workspace, or is not theirs to receive: the same answer for all of them, so an id says nothing about views the
 * person can't receive.
 */
export async function lockVisibleView(context: Context, savedViewId: string): Promise<SavedView> {
  const { tx, actor } = context;
  const [row] = await tx
    .select()
    .from(savedView)
    .where(and(eq(savedView.id, savedViewId), eq(savedView.workspaceId, actor.workspaceId)))
    .for('update');
  if (!row) throw new MutationRejection('not_found', 'Not found');
  const received = row.sharedWithTeamId === null ? row.userId === actor.userId : await hasAccessTo(context, actor, row);
  if (!received) throw new MutationRejection('not_found', 'Not found');
  return row;
}

/**
 * The person's own view: a view they may name (above), and then only its creator may change it, else `forbidden`. A
 * shared one they may name is one they have access to.
 */
async function lockOwnView(context: Context, savedViewId: string): Promise<SavedView> {
  const row = await lockVisibleView(context, savedViewId);
  if (row.userId !== context.actor.userId)
    throw new MutationRejection('forbidden', 'Only its creator can change a view');
  return row;
}

/** An owner or admin may delete a shared view they see whose creator has no access to it any more. */
async function mayDeleteForCreator(context: Context, view: SavedView): Promise<boolean> {
  const { tx, actor, permissions } = context;
  const membership = await permissions.findMembership(tx, actor);
  if (!isWorkspaceAdmin(membership?.role)) return false;
  return !(await hasAccessTo(context, { userId: view.userId, workspaceId: actor.workspaceId }, view));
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
 * `saved_view.update` (offline). Only the creator's own view (`not_found` for one the person may not name, `forbidden`
 * for one shared with them). Renames it, replaces its filters, or changes its layout; the scope and the project or team
 * never change. Values the view already has are a no-op that writes no change.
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

/**
 * `saved_view.set_display` (offline, #694). How the view groups, orders and shows its issues; `null` is the default.
 * Checks like `saved_view.update`: the creator's own view. Options the view already has are a no-op.
 */
export const savedViewSetDisplay: MutationHandler<'saved_view.set_display'> = async (args, context) => {
  const { tx } = context;
  const current = await lockOwnView(context, args.saved_view_id);
  if (canonical(current.display) === canonical(args.display)) return {};

  await tx.update(savedView).set({ display: args.display }).where(eq(savedView.id, current.id));
  await changes.upsert(tx, 'saved_view', current.id);
  return {};
};

/**
 * `saved_view.delete` (offline). The creator's own view (`not_found` for one the person may not name, or one already
 * deleted; `forbidden` for one shared with them), or, for an owner of the workspace, a shared view whose creator lost
 * access to it. A shared view's `delete` is in the team scope, so its team drops it.
 */
export const savedViewDelete: MutationHandler<'saved_view.delete'> = async (args, context) => {
  const { tx, actor } = context;
  const current = await lockVisibleView(context, args.saved_view_id);
  if (current.userId !== actor.userId && !(await mayDeleteForCreator(context, current))) {
    throw new MutationRejection('forbidden', 'Only its creator can delete a view');
  }
  const removed = await tx.delete(savedView).where(eq(savedView.id, current.id)).returning();
  const favorites = await dropFavoritesOf(tx, 'view', [current.id]);
  await changes.delete(tx, 'saved_view', removed);
  if (favorites.length > 0) await changes.delete(tx, 'favorite', favorites);
  return {};
};

/**
 * `saved_view.set_sharing` (offline, #444, P5). Shares the view with a team, or makes it personal again (`team_id:
 * null`). Checks, in the usual order: the view is one the person may name and the team one they see (`not_found`), the
 * person is the creator (`forbidden`), and the team is the view's own, or its project's (`validation_failed`, the
 * client doesn't offer anything else: My issues is never shared). Setting what it is is a no-op that writes no change.
 *
 * Sharing writes one `upsert`, now in the team scope: the people of the team receive the view, the creator among them.
 * Making it personal writes a `delete` in the team scope it had, then an `upsert` in the creator's: a person who held
 * the shared view drops it, and nobody else is sent anything.
 */
export const savedViewSetSharing: MutationHandler<'saved_view.set_sharing'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const current = await lockVisibleView(context, args.saved_view_id);
  if (args.team_id !== null) await permissions.assertCanSeeTeam(tx, actor, args.team_id);
  if (current.userId !== actor.userId) throw new MutationRejection('forbidden', 'Only its creator can change a view');
  // A personal view can outlive the access to what it is of; sharing it must not.
  if (!(await hasAccessTo(context, actor, current))) throw new MutationRejection('not_found', 'Not found');
  if (current.sharedWithTeamId === args.team_id) return {};

  if (args.team_id !== null) {
    const own = await teamOfView(tx, current);
    if (own !== args.team_id) {
      throw new MutationRejection('validation_failed', 'A view is shared only with its own team', {
        issues: [{ path: ['team_id'], message: 'Not the team of this view' }],
      });
    }
  }

  await tx.update(savedView).set({ sharedWithTeamId: args.team_id }).where(eq(savedView.id, current.id));
  // Before it is personal again, the team's copies go (the scope they were written under); the upsert is the creator's.
  if (args.team_id === null) await changes.delete(tx, 'saved_view', current);
  await changes.upsert(tx, 'saved_view', current.id);
  return {};
};

/** The team a view can be shared with: its own, its project's, none for My issues. */
async function teamOfView(tx: Transaction, view: SavedView): Promise<string | null> {
  if (view.scope === 'team') return view.teamId;
  if (view.scope === 'project' && view.projectId) {
    const [row] = await tx.select({ teamId: project.teamId }).from(project).where(eq(project.id, view.projectId));
    return row?.teamId ?? null;
  }
  return null;
}
