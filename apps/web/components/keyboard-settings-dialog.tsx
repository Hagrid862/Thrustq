'use client';

import { Dialog } from '@base-ui/react/dialog';
import { type RefObject, useRef } from 'react';
import { cx } from '../lib/cx';
import { useSingleKeyShortcuts } from '../lib/shortcuts/hooks';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { Button } from './button';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Toggle } from './toggle';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes on close: the menu that opened this is gone by then. */
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * "Keyboard shortcuts" from the workspace menu (WCAG 2.1.4): the switch for the single-key shortcuts, on unless turned
 * off. It applies at once and is kept in this browser (`lib/shortcuts/preference.ts`).
 */
export function KeyboardSettingsDialog({ open, onOpenChange, returnFocus }: Props) {
  const enabled = useSingleKeyShortcuts();
  const toggle = useRef<HTMLInputElement>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          initialFocus={toggle}
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-12 p-24',
          )}
        >
          <Dialog.Title className="text-section text-text-primary">Keyboard shortcuts</Dialog.Title>
          <Toggle
            ref={toggle}
            className="mt-16"
            label="Single-key shortcuts"
            description="Letters and symbols pressed on their own, like C, J or S. Shortcuts with ⌘ or Ctrl, the arrows, Enter and Esc always work. Saved in this browser."
            checked={enabled}
            onChange={(event) => setSingleKeyShortcuts(event.currentTarget.checked)}
          />
          <div className="mt-24 flex justify-end">
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
