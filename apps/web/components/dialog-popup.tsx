'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconX } from '@tabler/icons-react';
import { type ComponentProps, type Ref, useRef } from 'react';
import { coarsePointer } from '../lib/coarse-pointer';
import { cx } from '../lib/cx';
import { IconButton } from './icon-button';
import { levelThree, modalMotion } from './overlay';

/**
 * Where every dialog stands: in the middle of the window (`top` for one that grows downwards as it is typed into), and
 * on a phone as a sheet at the bottom, 8 px from the edges, as pickers, menus and the command menu open there.
 */
const place = {
  center: 'top-1/2 -translate-1/2',
  top: 'top-[18%] -translate-x-1/2',
} as const;

type Props = Omit<ComponentProps<typeof Dialog.Popup>, 'className' | 'ref'> & {
  /** Size and layout: width, height limit, padding, direction. */
  className?: string;
  at?: keyof typeof place;
  /** The "×" at the top right. Off only where the dialog has its own "Close" button. */
  close?: boolean;
  /** The "×", for a dialog that opens with the focus on it. */
  closeRef?: Ref<HTMLButtonElement>;
};

/**
 * The one dialog surface (`dialog`, components.md): level 3, `radius/12`, a `type/section` title and a "×" at the top
 * right of each. The "×" comes last in the tab order, so a form still opens on its first field.
 */
export function DialogPopup({
  className,
  children,
  at = 'center',
  close = true,
  closeRef,
  initialFocus,
  ...rest
}: Props) {
  const popup = useRef<HTMLDivElement>(null);

  return (
    <Dialog.Popup
      // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
      aria-modal="true"
      {...rest}
      ref={popup}
      // A dialog opened by the app rather than by its trigger would focus its first field on a phone too.
      initialFocus={initialFocus ?? (() => (coarsePointer() ? popup.current : true))}
      className={cx(
        levelThree,
        modalMotion,
        'fixed left-1/2 z-50 max-w-[calc(100vw-var(--space-16))] rounded-12',
        place[at],
        'max-md:top-auto max-md:bottom-8 max-md:w-[calc(100vw-var(--space-16))] max-md:translate-y-0',
        close && '[&_h2]:pr-32',
        className,
      )}
    >
      {children}
      {close && (
        <Dialog.Close
          ref={closeRef}
          render={
            <IconButton
              plain
              size="small"
              icon={IconX}
              label="Close dialog"
              className="absolute! top-16 right-12 bg-inherit"
            />
          }
        />
      )}
    </Dialog.Popup>
  );
}
