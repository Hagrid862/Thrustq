'use client';

import { Dialog } from '@base-ui/react/dialog';
import { Popover as BasePopover } from '@base-ui/react/popover';
import { type ReactElement, type ReactNode, type RefObject, useRef } from 'react';
import { cx } from '../lib/cx';
import { usePhone } from '../lib/use-phone';
import { overlayMotion, overlaySurface, scrimClass, sheetMotion, sheetSurface } from './overlay';
import { SheetClose, SheetHeader } from './sheet-header';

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
  /** Layout of the panel: its width and padding (`w-320 p-8`). Not colors. */
  className?: string;
  /** Phone web shows the panel as a bottom sheet on the scrim, as pickers do; `className` does not apply to it. */
  sheet?: boolean;
};

/**
 * A level-3 panel anchored to its trigger (components.md, the surface pickers and menus share):
 * `surface/overlay`, `radius/8`, `shadow/overlay`, 4 px from the trigger.
 *
 * A non-modal dialog that keeps focus: `Tab` cycles inside it, `Esc` or a click outside closes it,
 * and focus returns to the trigger (accessibility.md, focus rules). The page doesn't scroll-lock and
 * gets no scrim: that is for dialogs. Built on Base UI `Popover`; screens use this component.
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
  sheet,
}: Props) {
  const phone = usePhone();
  const sheetRef = useRef<HTMLDivElement>(null);
  if (sheet && phone) {
    return (
      <Dialog.Root open={open} defaultOpen={defaultOpen} onOpenChange={(next) => onOpenChange?.(next)}>
        <Dialog.Trigger render={trigger} disabled={disabled} />
        <Dialog.Portal>
          <Dialog.Backdrop forceRender className={scrimClass} />
          <Dialog.Popup
            ref={sheetRef}
            aria-label={label}
            // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
            aria-modal="true"
            // A touch focuses the sheet itself, not its first control.
            initialFocus={initialFocus ?? ((openType) => (openType === 'touch' ? sheetRef.current : true))}
            className={cx(sheetSurface, sheetMotion)}
          >
            <SheetHeader title={label} />
            {/* 12 inside the sheet's 4: 16, as the panel has. */}
            <div className="min-h-0 overflow-y-auto px-12 pt-4 pb-12">{children}</div>
            <Dialog.Close render={<SheetClose corner />} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }
  return (
    <BasePopover.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(next) => onOpenChange?.(next)}
      modal="trap-focus"
    >
      <BasePopover.Trigger render={trigger} disabled={disabled} />
      <BasePopover.Portal>
        <BasePopover.Positioner side={side} align={align} sideOffset={4} collisionPadding={8} className="z-50">
          <BasePopover.Popup
            aria-label={label}
            initialFocus={initialFocus}
            // No taller than the room beside the trigger; the rest scrolls. A caller's lower cap takes a `!`.
            className={cx(
              overlaySurface,
              overlayMotion,
              'relative max-h-(--available-height) scroll-py-4 overflow-y-auto',
              className,
            )}
          >
            {children}
            {/*
              Base UI traps focus only with a Close part inside, so touch screen readers can always get
              out. Hidden and out of the Tab order: `Esc` and a click outside close it for everyone else.
            */}
            <BasePopover.Close tabIndex={-1} className="sr-only">
              Close
            </BasePopover.Close>
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
