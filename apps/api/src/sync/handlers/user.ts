import { eq } from 'drizzle-orm';
import { user } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationHandler } from '../mutation.js';

/**
 * `user.set_name`, online. Sets the person's own display name (#585). The person is the actor, never an argument (the
 * schema is strict), so the membership the push has checked is the only check. The same name is a no-op. The account
 * belongs to no workspace, so the change writer writes it to every workspace the person is or was a member of
 * (data-model.md, "Sync scopes").
 *
 * Lock order: the person's row, then the change writer's counters. `no key update`, so inserts of rows that point at
 * the person (their foreign key checks take `key share`) don't wait for a rename.
 */
export const userSetName: MutationHandler<'user.set_name'> = async ({ name }, { tx, actor }) => {
  const [current] = await tx
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, actor.userId))
    .for('no key update');
  if (!current) throw new Error(`User ${actor.userId} does not exist`);
  if (current.name === name) return {};

  await tx.update(user).set({ name }).where(eq(user.id, actor.userId));
  await changes.upsert(tx, 'user', actor.userId);
  return {};
};
