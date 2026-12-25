import { DOCUMENT_TRASH_DAYS } from '@thrustq/shared';
import { and, asc, eq, isNull, lt } from 'drizzle-orm';
import { type Db, isAnyUuid } from '../database/database.js';
import { document, pageNotification, pageSubscription, project } from '../database/schema.js';
import { changes } from '../sync/change-writer.js';
import { dropFavoritesOf } from '../sync/handlers/favorite.js';

/**
 * Removes the documents that went to the trash `DOCUMENT_TRASH_DAYS` ago, `batchSize` a transaction, with everyone's
 * favorites of them; their comments, history and files go with the row. One of an archived project stays, as an issue
 * does. No change is written for the document: every local copy dropped it when it was deleted.
 */
export async function purgeDocuments(db: Db, now: Date, batchSize: number, signal?: AbortSignal): Promise<number> {
  const cutoff = new Date(now.getTime() - DOCUMENT_TRASH_DAYS * 86_400_000);
  let purged = 0;
  while (!signal?.aborted) {
    const taken = await db.transaction(async (tx) => {
      const found = await tx
        .select({ id: document.id })
        .from(document)
        .leftJoin(project, eq(project.id, document.projectId))
        .where(and(lt(document.deletedAt, cutoff), isNull(project.archivedAt)))
        .orderBy(asc(document.id))
        .limit(batchSize)
        .for('update', { of: document, skipLocked: true });
      const ids = found.map((row) => row.id);
      if (ids.length === 0) return 0;
      const favorites = await dropFavoritesOf(tx, 'document', ids);
      // What was about them; every local copy dropped these when the document was deleted.
      await tx.delete(pageNotification).where(isAnyUuid(pageNotification.documentId, ids));
      await tx.delete(pageSubscription).where(isAnyUuid(pageSubscription.documentId, ids));
      await tx.delete(document).where(isAnyUuid(document.id, ids));
      // Last: the change writer's counter comes after every other lock.
      if (favorites.length > 0) await changes.delete(tx, 'favorite', favorites);
      return ids.length;
    });
    purged += taken;
    if (taken < batchSize) break;
  }
  return purged;
}
