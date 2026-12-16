import { sql } from 'drizzle-orm';
import { groupCollapse } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationHandler } from '../mutation.js';

// The collapsed groups of the issue lists (#449; P6; group-collapse-state.md, sync-protocol.md decision 54): the person's
// own setting, one row per status, in their user scope, so the change reaches that person's devices only. It writes no
// Activity: a view preference is not issue data. The person is the actor, never an argument (the schema is strict).

/**
 * `preference.set_group_collapsed`, offline. Sets whether the group of `status` is closed for the person, in every list.
 * A row that already says the same is a no-op that writes no change. Closing or opening a group names no issue, project
 * or team, so there is nothing to check but the membership the push has already checked; two devices changing different
 * statuses touch different rows, and two changing one status are last write wins.
 */
export const preferenceSetGroupCollapsed: MutationHandler<'preference.set_group_collapsed'> = async (args, context) => {
  const { tx, actor } = context;
  const [changed] = await tx
    .insert(groupCollapse)
    .values({ userId: actor.userId, workspaceId: actor.workspaceId, status: args.status, collapsed: args.collapsed })
    .onConflictDoUpdate({
      target: [groupCollapse.userId, groupCollapse.workspaceId, groupCollapse.status],
      set: { collapsed: args.collapsed },
      setWhere: sql`${groupCollapse.collapsed} is distinct from ${args.collapsed}`,
    })
    .returning({ id: groupCollapse.id });
  if (changed) await changes.upsert(tx, 'group_collapse', changed.id);
  return {};
};
