'use client';

import { Tooltip as LurtTooltip } from '@lurtia/lurt';
import type { ReactElement } from 'react';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { ShortcutKeys } from './shortcut-keys';

/** `--motion-tooltip-delay` (tokens.md, Motion): how long the pointer rests before the tooltip shows. */
export const TOOLTIP_DELAY = 400;

type Props = {
  /** The control it explains: one focusable element (a button). It gets `aria-describedby` while the tooltip shows. */
  children: ReactElement;
  /** The same words as the button and the command menu ("Create issue"), or the reason it's disabled ("Needs a connection"). */
  label: string;
  /**
   * The action's shortcut in the registry, shown as a keycap after the label ("Create issue `C`"). A hint
   * only: put `aria-keyshortcuts` on the control too (`IconButton` does).
   */
  shortcut?: ShortcutId;
  side?: 'top' | 'bottom' | 'left' | 'right';
};

/**
 * `tooltip` (components.md, accessibility.md "Feedback"): Lurt's dark bubble, with the keycap of a shortcut. Shows after
 * 400 ms of hover or at once on keyboard focus, stays while the pointer is over it, and `Esc` hides it (WCAG 1.4.13).
 * `role="tooltip"`, linked to the control with `aria-describedby` while it shows.
 *
 * Works on `aria-disabled` controls (they stay focusable), not on `disabled` ones. Not shown on touch.
 */
export function Tooltip({ children, label, shortcut, side = 'bottom' }: Props) {
  return (
    <LurtTooltip
      label={
        shortcut ? (
          // The keycaps take the colors of the bubble.
          <span className="flex items-center gap-2 [&_kbd]:border-current/30 [&_kbd]:bg-current/10 [&_kbd]:text-inherit [&_kbd]:shadow-none">
            {label}
            <ShortcutKeys shortcut={shortcut} aria-hidden />
          </span>
        ) : (
          label
        )
      }
      placement={side}
      delay={TOOLTIP_DELAY}
    >
      {children}
    </LurtTooltip>
  );
}
