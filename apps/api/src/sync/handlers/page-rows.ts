import { isAnyUuid, type Transaction } from '../../database/database.js';
import { pageNotification, pageSubscription } from '../../database/schema.js';
import { changes } from '../change-writer.js';

// Everyone's notifications and subscriptions of documents follow their document: they are in its scope, so a document
// that moves or goes to the trash takes them along in the change log (#810).

/** Rows per statement of the change writer. */
const CHUNK = 5000;

function chunks<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let from = 0; from < rows.length; from += CHUNK) out.push(rows.slice(from, from + CHUNK));
  return out;
}

/**
 * The rows of these documents, locked in id order: one deleted meanwhile (read and cleared, or expired) would leave the
 * change writer an id with no row.
 */
export async function pageRowsOf(tx: Transaction, documentIds: readonly string[]) {
  const notifications = await tx
    .select()
    .from(pageNotification)
    .where(isAnyUuid(pageNotification.documentId, documentIds))
    .orderBy(pageNotification.id)
    .for('update');
  const subscriptions = await tx
    .select()
    .from(pageSubscription)
    .where(isAnyUuid(pageSubscription.documentId, documentIds))
    .orderBy(pageSubscription.id)
    .for('update');
  return { notifications, subscriptions };
}

type PageRows = Awaited<ReturnType<typeof pageRowsOf>>;

/** Their `delete` under the place the document is in now: call it before the document moves. */
export async function deletePageRows(tx: Transaction, { notifications, subscriptions }: PageRows): Promise<void> {
  for (const rows of chunks(notifications)) await changes.delete(tx, 'page_notification', rows);
  for (const rows of chunks(subscriptions)) await changes.delete(tx, 'page_subscription', rows);
}

/** Their `upsert` as the document is now: in the trash that is a delete, as for the document itself. */
export async function upsertPageRows(tx: Transaction, { notifications, subscriptions }: PageRows): Promise<void> {
  for (const rows of chunks(notifications)) {
    await changes.upsert(
      tx,
      'page_notification',
      rows.map((row) => row.id),
    );
  }
  for (const rows of chunks(subscriptions)) {
    await changes.upsert(
      tx,
      'page_subscription',
      rows.map((row) => row.id),
    );
  }
}
