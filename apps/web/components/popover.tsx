'use client';

import { Popover as LurtPopover, PopoverClose, PopoverContent, PopoverTrigger } from '@lurtia/lurt';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { cx } from '../lib/cx';

type Props = {
  /** The button that opens the popover. It gets `aria-haspopup="dialog"`, `aria-expanded` and focus back on close. */
  trigger: ReactElement;
  /** The popover's accessible name, e.g. "Filters". */
  label: string;
  children: ReactNode;
  /** Controlled open state, e.g. to open from a shortcut. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where it opens relative to the trigger: under it, aligned to its start edge, by default. */
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  /** What gets focus on open; the first tabbable element inside by default. */
  initialFocus?: RefObject<HTMLElement | null>;
  disabled?: boolean;
  /** Layout of the panel: its width and padding (`w-80 p-2`). Not colors. */
  className?: string;
};

/**
 * A panel anchored to its trigger: Lurt's popover without the arrow, 8 px from the trigger. What does not fit the
 * window scrolls inside it, and it eases to its new size when its content changes.
 *
 * A non-modal dialog that keeps focus: `Tab` cycles inside it, `Esc` or a click outside closes it,
 * and focus returns to the trigger (accessibility.md, focus rules). The page doesn't scroll-lock and
 * gets no scrim: that is for dialogs. Screens use this component.
 */
export function Popover({
  trigger,
  label,
  children,
  open,
  defaultOpen,
  onOpenChange,
  side = 'bottom',
  align = 'start',
  initialFocus,
  disabled,
  className,
}: Props) {
  return (
    <LurtPopover open={open} defaultOpen={defaultOpen} onOpenChange={(next) => onOpenChange?.(next)} modal="trap-focus">
      <PopoverTrigger render={trigger} disabled={disabled} />
      <PopoverContent
        aria-label={label}
        arrow={false}
        placement={side}
        align={align}
        initialFocus={initialFocus}
        className={cx('w-auto gap-0', className)}
      >
        {children}
        {/*
          Base UI traps focus only with a Close part inside, so touch screen readers can always get
          out. Hidden and out of the Tab order: `Esc` and a click outside close it for everyone else.
        */}
        <PopoverClose tabIndex={-1} className="sr-only">
          Close
        </PopoverClose>
      </PopoverContent>
    </LurtPopover>
  );
}
