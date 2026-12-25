/**
 * The arithmetic of one virtualized board column (#111), apart from React. Cards have no fixed height (a title wraps,
 * the detail and label rows come and go), so each card's height is measured once it is drawn and, until then, a
 * guess. The tops are prefix sums of those heights and the cards in view come from the list's `visibleRange`.
 */
import type { ListLayout } from '../list/windowing';

/**
 * What a card is assumed to take before it is measured: padding, the ID row, a title of one or two lines and a row
 * of details. A wrong guess costs a small shift of the scrollbar, never a wrong card.
 */
export const ESTIMATED_CARD_HEIGHT = 112;

/** Where each card starts in the column, from its measured height or the guess. `ids` are in display order. */
export function layoutColumn(ids: readonly string[], measured: ReadonlyMap<string, number>): ListLayout {
  const offsets = new Array<number>(ids.length + 1);
  let top = 0;
  for (let index = 0; index < ids.length; index++) {
    offsets[index] = top;
    top += measured.get(ids[index] as string) ?? ESTIMATED_CARD_HEIGHT;
  }
  offsets[ids.length] = top;
  return { offsets };
}

/** The part of a measure worth a re-layout: a half pixel is rounding, not a change. */
export function heightChanged(previous: number | undefined, next: number): boolean {
  return previous === undefined || Math.abs(previous - next) >= 0.5;
}
