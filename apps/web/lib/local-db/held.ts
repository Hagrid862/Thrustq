/**
 * What this device still holds, for a page whose own store may not have read it: every tab shares one database.
 */
import type { MutationEnvelope } from '@thrustq/shared';
import { liveQuery } from 'dexie';
import { journaledMutations } from './journal';
import type { LocalDatabase } from './schema';

/** Where this device has a comment: in the confirmed copy, on its way (queued by any tab), or nowhere. */
export type CommentHold = 'confirmed' | 'queued' | 'gone';

/** Where a comment is now. One the server refused is `gone`. */
export async function commentHold(db: LocalDatabase, commentId: string): Promise<CommentHold> {
  // A comment on an issue or on a document (#710).
  const creates = ({ name, args }: Pick<MutationEnvelope, 'name' | 'args'>) =>
    (name === 'comment.create' || name === 'document_comment.create') && args.id === commentId;
  // The journal first: a copy leaves it only after the queue has the entry.
  if (journaledMutations(db.name).some(creates)) return 'queued';
  return db.transaction('r', db.queue, db.comment, db.document_comment, async () => {
    const row = (await db.comment.get(commentId)) ?? (await db.document_comment.get(commentId));
    if (row !== undefined) return 'confirmed';
    return (await db.queue.filter(creates).count()) > 0 ? 'queued' : 'gone';
  });
}

/**
 * Calls `change` with where the comment is, now and whenever the queue changes, also by another tab. Never queries a
 * closed database: that would bring a deleted one back, empty. Returns a function that stops it.
 */
export function watchComment(
  db: LocalDatabase,
  commentId: string,
  change: (hold: CommentHold) => void,
  failed: (error: unknown) => void,
): () => void {
  const subscription = liveQuery(async () => {
    if (!db.isOpen()) return null;
    // Also when the journal answers: what a query has not read, it does not hear about.
    await db.queue.count();
    return commentHold(db, commentId);
  }).subscribe({
    next: (hold) => {
      if (hold) change(hold);
    },
    error: (error) => {
      if (db.isOpen()) failed(error);
    },
  });
  return () => subscription.unsubscribe();
}
