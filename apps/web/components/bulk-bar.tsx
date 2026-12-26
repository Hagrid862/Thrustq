'use client';

import { IconX } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Button } from './button';
import { levelThree } from './overlay';

type Props = {
  /** How many issues are selected (bulk edit, #453). The bar is not drawn for none. */
  count: number;
  /** Clears the selection: the button, as `Esc` does. */
  onClear: () => void;
  /** What can be done with the selection from the bar itself: archive and delete (#776). */
  actions?: ReactNode;
  className?: string;
};

/**
 * `bulk/bar` (#453, P16; no Figma frame, built from tokens.md "Elevation" and the toast's level-3 surface): "3 selected" and
 * a Clear button, 16 px above the bottom of the window and centered in it, while issues are selected. It is fixed, so it
 * takes no room in the layout and the list's virtual window is not moved; what it covers is the end of the content:
 * the list ends with `BULK_BAR_ROOM` of space while the bar is shown, and the board's columns are that much shorter
 * (WCAG 2.4.11: a focused row is never under it). The count is said to screen readers by the selection itself when it changes (a polite line in the shell's
 * live region), so the bar is not a live region of its own. The keys that act on the selection are the ones for one
 * issue (`S P A L I`, `⌘K`).
 */
export function BulkBar({ count, onClear, actions, className }: Props) {
  if (count === 0) return null;
  return (
    <div
      data-bulk-bar
      className={cx(
        levelThree,
        'fixed bottom-16 left-1/2 z-20 flex -translate-x-1/2 items-center gap-12 rounded-12 py-6 pr-6 pl-12 text-body text-text-primary',
        className,
      )}
    >
      <span className="whitespace-nowrap tabular-nums">{count} selected</span>
      {actions}
      <Button variant="text" size="small" icon={IconX} shortcut="close" onClick={onClear}>
        Clear selection
      </Button>
    </div>
  );
}

/** The space the bar needs under the content: its height (the 28 px button and 6 px padding) and its 16 px offset, with room to spare. */
export const BULK_BAR_ROOM = 72;
