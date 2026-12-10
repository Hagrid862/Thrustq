import { and, eq } from 'drizzle-orm';
import { label } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';

/**
 * `label.create` (data-model.md, "Named mutations"; online). Any current member may create one (D22): the push already
 * checked the membership, and the mutation names no row, so there is nothing else to see or to be allowed. Labels
 * are workspace-wide (D14).
 *
 * A name that is used already in the workspace, ignoring case, is `label_name_taken` and the label that has it stays
 * as it is: the dialog shows the rejection inline. The unique index on `(workspace_id, lower(name))` decides, so two
 * people creating the same label at once get one label and one rejection: the insert of the second waits for the first
 * to commit, then finds the conflict. `id_conflict` for an `id` that is in use, checked first.
 *
 * Lock order: only the row it inserts, then the change writer's counter. Adds no Activity: a label belongs to no issue.
 */
export const labelCreate: MutationHandler<'label.create'> = async ({ id, name, color }, { tx, actor }) => {
  const [taken] = await tx.select({ id: label.id }).from(label).where(eq(label.id, id));
  if (taken) throw new MutationRejection('id_conflict', 'This id is already in use');

  // No conflict target: the primary key and the name's index both count. A create that commits between the check
  // above and this insert is told apart below.
  const created = await tx
    .insert(label)
    .values({ id, workspaceId: actor.workspaceId, name, color })
    .onConflictDoNothing()
    .returning({ id: label.id });
  if (created.length === 0) {
    const [sameId] = await tx.select({ id: label.id }).from(label).where(eq(label.id, id));
    if (sameId) throw new MutationRejection('id_conflict', 'This id is already in use');
    throw new MutationRejection('label_name_taken', 'A label with this name exists');
  }

  await changes.upsert(tx, 'label', id);
  return {};
};

/** The label of a mutation, found in the actor's workspace (`not_found` for any other, or for one that doesn't exist). */
export async function assertLabelInWorkspace(
  { tx, actor }: Pick<MutationContext, 'tx' | 'actor'>,
  labelId: string,
): Promise<void> {
  const [found] = await tx
    .select({ id: label.id })
    .from(label)
    .where(and(eq(label.id, labelId), eq(label.workspaceId, actor.workspaceId)));
  if (!found) throw new MutationRejection('not_found', 'Not found');
}
