import type { MatchRange } from '@thrustq/shared';
import type { ReactNode } from 'react';

/**
 * `text` with the stretches in `ranges` (sorted, not overlapping: `matchRanges`) in a `<mark>`, to show which words a
 * search matched (#460). It builds React text nodes and elements, never HTML, so the text of an issue is shown as it
 * is, `<` and `&` included. The text stays whole, in the same order: a screen reader reads it once, as without marks,
 * and `<mark>` adds no name of its own. The colour is `accent/text` (4.65:1 on the lightest row state, 8.03 dark) and
 * the weight is heavier too, so the mark is not colour alone. The browser's own yellow fill is cleared.
 */
export function HighlightedText({ text, ranges }: { text: string; ranges?: readonly MatchRange[] }) {
  if (!ranges || ranges.length === 0) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { start, end } of ranges) {
    // Ranges that don't fit the text (a stale one) are skipped rather than cutting it wrongly.
    if (start < at || end <= start || end > text.length) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={start} className="bg-transparent font-semibold text-accent-text">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}
