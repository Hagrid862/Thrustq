'use client';

import { IconSquareCheckFilled, IconX } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Button } from './button';
import { Icon } from './icon';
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
        'fixed bottom-16 left-1/2 z-20 flex w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-8 rounded-12 p-8 text-body text-text-primary',
        className,
      )}
    >
      <span className="flex items-center gap-8 pr-8 pl-8 text-body-medium whitespace-nowrap tabular-nums">
        <Icon as={IconSquareCheckFilled} className="text-accent-text" />
        {count} selected
      </span>
      {/* Apart from the count and from leaving the selection: what is done to it. */}
      <span className="flex items-center gap-8 border-x border-border-default px-8 empty:hidden">{actions}</span>
      <Button variant="text" icon={IconX} shortcut="close" onClick={onClear}>
        Clear selection
      </Button>
    </div>
  );
}

/** The space the bar needs under the content: its height (the 28 px button and 8 px padding) and its 16 px offset, with room to spare. */
export const BULK_BAR_ROOM = 80;
