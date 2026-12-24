import { describe, expect, it } from 'vitest';
import { compareFavorites, reorderFavorites } from './favorite.js';

const favorite = (target_id: string, position: number) => ({
  id: `f-${target_id}`,
  kind: 'issue' as const,
  target_id,
  position,
});
const list = [favorite('c', 3), favorite('a', 1), favorite('b', 2)];
const order = (moved: string, before: string | null) =>
  reorderFavorites(list, { kind: 'issue', target_id: moved, before_target_id: before })?.map((row) => row.target_id);

describe('favorites (#699)', () => {
  it('are ordered by position, then id', () => {
    expect([favorite('b', 1), favorite('a', 1)].sort(compareFavorites).map((row) => row.target_id)).toEqual(['a', 'b']);
  });

  it('move before another one or to the end', () => {
    expect(order('c', 'a')).toEqual(['c', 'a', 'b']);
    expect(order('a', null)).toEqual(['b', 'c', 'a']);
    // What it was to go before is gone: the end.
    expect(order('a', 'gone')).toEqual(['b', 'c', 'a']);
  });

  it('have nothing to move where they are, before themselves, or when not there', () => {
    expect(order('a', 'b')).toBeUndefined();
    expect(order('c', null)).toBeUndefined();
    expect(order('b', 'b')).toBeUndefined();
    expect(order('gone', null)).toBeUndefined();
  });
});
