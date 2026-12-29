'use client';

import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { type ReactElement, useId, useState } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { levelThree } from './overlay';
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
 * `tooltip` (components.md, accessibility.md "Feedback"): a level-3 label, `radius/6`, `type/small`,
 * with the boxed `kbd` when there is a shortcut. Shows after 400 ms of hover or at once on keyboard
 * focus, stays while the pointer is over it, and `Esc` hides it (WCAG 1.4.13). `role="tooltip"`, linked
 * to the control with `aria-describedby` while it shows. Fades only (no scale).
 *
 * Works on `aria-disabled` controls (they stay focusable), not on `disabled` ones. Not shown on touch.
 * Built on Base UI `Tooltip`; screens use this component.
 */
export function Tooltip({ children, label, shortcut, side = 'bottom' }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);

  return (
    <BaseTooltip.Root open={open} onOpenChange={setOpen}>
      <BaseTooltip.Trigger
        render={children}
        delay={TOOLTIP_DELAY}
        closeDelay={0}
        aria-describedby={open ? id : undefined}
      />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6} collisionPadding={8} className="z-50">
          <BaseTooltip.Popup
            id={id}
            role="tooltip"
            className={cx(
              levelThree,
              'flex items-center gap-1.5 rounded-6 px-1.5 py-1 text-small text-text-primary transition-opacity duration-(--motion-menu-in) data-ending-style:duration-(--motion-menu-out) data-instant:transition-none data-starting-style:opacity-0 data-ending-style:opacity-0',
            )}
          >
            {label}
            {shortcut && <ShortcutKeys shortcut={shortcut} aria-hidden />}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
