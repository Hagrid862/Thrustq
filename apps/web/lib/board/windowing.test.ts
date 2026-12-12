import { describe, expect, it } from 'vitest';
import { visibleRange } from '../list/windowing';
import { ESTIMATED_CARD_HEIGHT, heightChanged, layoutColumn } from './windowing';

describe('layoutColumn', () => {
  it('guesses the height of a card that has not been measured', () => {
    const layout = layoutColumn(['a', 'b'], new Map());
    expect(layout.offsets).toEqual([0, ESTIMATED_CARD_HEIGHT, ESTIMATED_CARD_HEIGHT * 2]);
  });

  it('uses a measured height over the guess, wherever the card is', () => {
    const layout = layoutColumn(['a', 'b', 'c'], new Map([['b', 200]]));
    expect(layout.offsets).toEqual([
      0,
      ESTIMATED_CARD_HEIGHT,
      ESTIMATED_CARD_HEIGHT + 200,
      ESTIMATED_CARD_HEIGHT * 2 + 200,
    ]);
  });

  it('is empty for an empty column', () => {
    expect(layoutColumn([], new Map()).offsets).toEqual([0]);
  });

  it('feeds the list range: the cards in view, and none of the rest', () => {
    const ids = Array.from({ length: 1_000 }, (_, index) => String(index));
    const layout = layoutColumn(ids, new Map());
    const range = visibleRange(layout, 0, 800, 300);
    expect(range.start).toBe(0);
    expect(range.end).toBeLessThan(15);
    const deep = visibleRange(layout, 50_000, 50_800, 300);
    expect(deep.start).toBeGreaterThan(400);
    expect(deep.end - deep.start).toBeLessThan(20);
  });
});

describe('heightChanged', () => {
  it('counts a first measure and a real change, not rounding', () => {
    expect(heightChanged(undefined, 90)).toBe(true);
    expect(heightChanged(90, 90.3)).toBe(false);
    expect(heightChanged(90, 112)).toBe(true);
  });
});
