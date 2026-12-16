import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { project, type SavedView, savedView } from '../../database/schema.js';
import type { PermissionService } from '../../permission/permission.service.js';
import { changes } from '../change-writer.js';
import { type MutationHandler, MutationRejection } from '../mutation.js';

// Saved views (#128, #444; data-model.md "saved_view", sync-protocol.md "Saved views"): personal until the creator shares
// one with a team (P5). A personal view is in the user scope, so only its creator can read, change or delete it, and a
// view of anybody else's looks exactly like one that doesn't exist (`not_found`). A shared view is in the team scope (and
// its project's, for a view of a project), so everybody who receives it can name it, and then only its creator may
// change, share or delete it: `forbidden` for anybody else. They write no Activity: a view is not issue data.
//
// A personal view keeps working when its project or team is lost: nothing here checks the project or the team after the
// create, and the change of a personal view has no project column, so the pull still delivers it. The client matches the
// issues it can see, which for a lost project is none. A shared view goes with the team or project it is shared under.

interface Context {
  tx: Transaction;
  actor: { userId: string; workspaceId: string };
  permissions: PermissionService;
}

/**
 * A view the person may name, row-locked: their own, or one shared with a team they see (and with the project they
 * see, for a view of a project): what they receive. `not_found` for a view that doesn't exist, is in another
 * workspace, or is someone else's and not shared with them: the same answer for all of them, so an id says nothing
 * about views the person can't receive.
 */
async function lockVisibleView({ tx, actor, permissions }: Context, savedViewId: string): Promise<SavedView> {
  const [row] = await tx
    .select()
    .from(savedView)
    .where(and(eq(savedView.id, savedViewId), eq(savedView.workspaceId, actor.workspaceId)))
    .for('update');
  if (!row) throw new MutationRejection('not_found', 'Not found');
  if (row.userId === actor.userId) return row;
  if (
    row.sharedWithTeamId === null ||
    !(await permissions.canSeeTeam(tx, actor, row.sharedWithTeamId)) ||
    (row.projectId !== null && !(await permissions.canSeeProject(tx, actor, row.projectId)))
  ) {
    throw new MutationRejection('not_found', 'Not found');
  }
  return row;
}

/** The person's own view: a view they may name (above), and then only its creator may change it, else `forbidden`. */
async function lockOwnView(context: Context, savedViewId: string): Promise<SavedView> {
  const row = await lockVisibleView(context, savedViewId);
  if (row.userId !== context.actor.userId)
    throw new MutationRejection('forbidden', 'Only its creator can change a view');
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
 * `saved_view.delete` (offline). Only the creator's own view (`not_found` for one the person may not name, or one
 * already deleted; `forbidden` for one shared with them). A shared view's `delete` is in the team scope, so its team
 * drops it.
 */
export const savedViewDelete: MutationHandler<'saved_view.delete'> = async (args, context) => {
  const { tx } = context;
  const current = await lockOwnView(context, args.saved_view_id);
  const removed = await tx.delete(savedView).where(eq(savedView.id, current.id)).returning();
  await changes.delete(tx, 'saved_view', removed);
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
