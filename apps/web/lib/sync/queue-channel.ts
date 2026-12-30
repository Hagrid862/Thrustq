/**
 * Tells the other tabs on this local database that a change was queued here (#580). Online they would see it with
 * their next pull; offline, or with the server down, nothing else brings it to them. Also that the server's refusal of
 * a change was found, or that the refused change left or was taken after all (#678): sync stops and goes on with it.
 */
import type { Transaction } from 'dexie';
import type { LocalDatabase } from '../local-db';

/**
 * Posts after every committed transaction of this tab that added to the queue or touched a refused change, and calls
 * `onQueuedElsewhere` when another tab posts. Returns a function that stops both.
 */
export function shareQueue(db: LocalDatabase, onQueuedElsewhere: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(`${db.name}:queue`);
  let closed = false;
  channel.onmessage = () => onQueuedElsewhere();
  // One message for a transaction, however many entries it touches (a bulk edit).
  const announced = new WeakSet<Transaction>();
  const announce = (transaction: Transaction) => {
    if (announced.has(transaction)) return;
    announced.add(transaction);
    transaction.on('complete', () => {
      if (!closed) channel.postMessage(null);
    });
  };
  db.queue.hook('creating', (_key, _entry, transaction) => announce(transaction));
  db.queue.hook('updating', (changes, _key, entry, transaction) => {
    if (entry.refused || 'refused' in changes) announce(transaction);
  });
  db.queue.hook('deleting', (_key, entry, transaction) => {
    if (entry.refused) announce(transaction);
  });
  return () => {
    closed = true;
    channel.close();
  };
}
