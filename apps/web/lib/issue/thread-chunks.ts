import type { ThreadItem } from './activity';

/** How many rows of the thread are laid out together. */
export const CHUNK_ROWS = 50;

export type ThreadChunk = { readonly id: number; readonly items: ThreadItem[] };

const keyOf = (item: ThreadItem) => `${item.type}:${item.id}`;

/**
 * Cuts the thread into runs of rows. A row stays in the chunk it was first put in, which `placed` remembers between
 * calls, so that it isn't made anew (and an edit that is open in it lost) when a row is added or removed somewhere
 * above it: a new row joins the chunk before it, and only one added at the end starts a new chunk. The one exception
 * is a row whose time changed so that it now belongs elsewhere in the order.
 */
export function chunkThread(thread: readonly ThreadItem[], placed: Map<string, number>): ThreadChunk[] {
  const keys = thread.map(keyOf);
  // Past this one every row is new: only there may a new chunk start.
  const lastPlaced = keys.findLastIndex((key) => placed.has(key));
  const chunks: ThreadChunk[] = [];
  let current: ThreadChunk | undefined;
  for (const [index, item] of thread.entries()) {
    const key = keys[index] as string;
    const next = keys[index + 1];
    const after = next === undefined ? undefined : placed.get(next);
    let id = placed.get(key);
    // Out of order with the rows around it: its time changed, and it goes where it is now.
    if (id !== undefined && current && id < current.id) id = undefined;
    else if (id !== undefined && after !== undefined && after >= (current?.id ?? 0) && id > after) id = undefined;
    if (id === undefined) {
      if (!current) id = after ?? 0;
      else id = current.items.length >= CHUNK_ROWS && index > lastPlaced ? current.id + 1 : current.id;
    }
    placed.set(key, id);
    if (current?.id !== id) {
      current = { id, items: [] };
      chunks.push(current);
    }
    current.items.push(item);
  }
  return chunks;
}
