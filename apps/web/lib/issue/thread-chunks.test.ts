import { describe, expect, it } from 'vitest';
import type { ThreadItem } from './activity';
import { CHUNK_ROWS, chunkThread } from './thread-chunks';

const rows = (from: number, to: number): ThreadItem[] =>
  Array.from({ length: to - from }, (_, i) => ({ type: 'comment', id: `r${from + i}` }));

const row = (id: string): ThreadItem => ({ type: 'event', id });

/** A thread of three chunks and a half, cut once, and what changes of it do to the chunks. */
function cut() {
  const placed = new Map<string, number>();
  const thread = rows(0, CHUNK_ROWS * 3.5);
  chunkThread(thread, placed);
  const before = new Map(placed);
  /** The chunks of the changed thread, and the rows that left the chunk they were in (and would be drawn anew). */
  const change = (next: ThreadItem[]) => {
    const chunks = chunkThread(next, placed);
    expect(chunks.flatMap((chunk) => chunk.items)).toEqual(next);
    expect(new Set(chunks.map((chunk) => chunk.id)).size).toBe(chunks.length);
    const moved = [...before.keys()].filter((key) => placed.get(key) !== before.get(key));
    return { sizes: chunks.map((chunk) => chunk.items.length), moved };
  };
  return { thread, change };
}

describe('chunkThread', () => {
  it('cuts a thread into runs of one size', () => {
    const chunks = chunkThread(rows(0, CHUNK_ROWS * 2 + 1), new Map());
    expect(chunks.map((chunk) => chunk.items.length)).toEqual([CHUNK_ROWS, CHUNK_ROWS, 1]);
    expect(chunkThread([], new Map())).toEqual([]);
  });

  it('fills the last chunk and starts a new one for rows added at the end', () => {
    const { thread, change } = cut();
    const half = CHUNK_ROWS / 2;
    expect(change([...thread, ...rows(1000, 1000 + half + 1)])).toEqual({
      sizes: [CHUNK_ROWS, CHUNK_ROWS, CHUNK_ROWS, CHUNK_ROWS, 1],
      moved: [],
    });
  });

  it('moves no row when rows are removed, also the first of a chunk', () => {
    const { thread, change } = cut();
    const gone = new Set(['r0', `r${CHUNK_ROWS}`, `r${CHUNK_ROWS + 1}`]);
    expect(change(thread.filter((item) => !gone.has(item.id))).moved).toEqual([]);
  });

  it('moves no row when older rows arrive in the middle or at the start', () => {
    const { thread, change } = cut();
    const next = [...thread];
    next.splice(CHUNK_ROWS, 0, row('a'), row('b'), row('c'));
    next.splice(10, 0, row('d'), row('e'));
    next.unshift(row('f'));
    expect(change(next).moved).toEqual([]);
  });

  it('moves a whole chunk of rows when it is removed, and no row of another', () => {
    const { thread, change } = cut();
    expect(change([...thread.slice(0, CHUNK_ROWS), ...thread.slice(CHUNK_ROWS * 2)]).moved).toEqual([]);
  });

  it('moves only the row whose time changed', () => {
    for (const [from, to] of [
      [5, CHUNK_ROWS * 3],
      [CHUNK_ROWS * 3, 5],
      [5, CHUNK_ROWS * 2 + 1],
      [5, CHUNK_ROWS * 3.5 - 1],
      [CHUNK_ROWS * 3.5 - 1, 0],
    ] as const) {
      const { thread, change } = cut();
      const next = [...thread];
      const [taken] = next.splice(from, 1) as [ThreadItem];
      next.splice(to, 0, taken);
      expect(change(next).moved, `from ${from} to ${to}`).toEqual([`comment:${taken.id}`]);
    }
  });
});
