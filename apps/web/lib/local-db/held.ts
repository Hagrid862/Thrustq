/**
 * What this device still holds, for a page whose own store may not have read it: every tab shares one database.
 */
import type { MutationEnvelope } from '@thrustq/shared';
import { journaledMutations } from './journal';
import type { LocalDatabase } from './schema';

/**
 * Whether a comment is confirmed here, queued by any tab, or on its way into the queue. A comment the server refused is
 * none of these.
 */
export async function holdsComment(db: LocalDatabase, commentId: string): Promise<boolean> {
  const creates = ({ name, args }: Pick<MutationEnvelope, 'name' | 'args'>) =>
    name === 'comment.create' && args.id === commentId;
  // The journal first: a copy leaves it only after the queue has the entry.
  if (journaledMutations(db.name).some(creates)) return true;
  return db.transaction('r', db.queue, db.comment, async () => {
    if ((await db.comment.get(commentId)) !== undefined) return true;
    return (await db.queue.filter(creates).count()) > 0;
  });
}
