'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Dialog } from '@base-ui/react/dialog';
import { type ReactElement, type ReactNode, type RefObject, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { Button } from './button';
import { levelThree, modalMotion, scrimClass } from './overlay';

/** `default` is the Figma `Kind=confirm` dialog; `danger` is `Kind=destructive`. */
export type ConfirmDialogTone = 'default' | 'danger';

type Props = {
  /** A question naming the object: "Make Web public?", "Remove Ana?". The dialog's accessible name. */
  title: string;
  /**
   * The body, `type/reading` in `text/secondary`: what will happen, with numbers for a destructive
   * one ("Ana will lose access to 3 private projects. 12 issues will be unassigned."). Describes the dialog.
   */
  children: ReactNode;
  /** The verb, with the name when destructive ("Make public", "Remove Ana"). Never "OK", "Yes" or "Submit". */
  confirmLabel: string;
  /** `danger`: `role="alertdialog"`, the filled red confirm button, and focus starts on Cancel. */
  tone?: ConfirmDialogTone;
  /**
   * Runs the action. While a returned promise (any thenable) is pending both buttons are inert, the confirm button is
   * `aria-busy`, and `Esc` does nothing; the dialog closes when it resolves and stays open when it
   * rejects (the caller reports the error, e.g. with a toast).
   */
  onConfirm: () => void | PromiseLike<void>;
  /** Called when the dialog closes without confirming (Cancel or `Esc`). */
  onCancel?: () => void;
  /**
   * Why the action can't run right now ("Needs a connection"). The confirm button stays focusable but
   * `aria-disabled`, described by this note, shown next to the buttons.
   */
  unavailable?: string;
  /** The button that opens the dialog. Leave out and control `open` when it opens from a menu or shortcut. */
  trigger?: ReactElement;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Where focus goes on close. By default the trigger, or the element focused before it opened; pass
   * this when that element is gone by then (a menu item that closed with its menu).
   */
  returnFocus?: RefObject<HTMLElement | null>;
};

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as PromiseLike<unknown> | null | undefined)?.then === 'function';
}

/**
 * `dialog` (components.md "Feedback", accessibility.md "Dialog"): a confirmation on `overlay/scrim`.
 * Level 3 with `radius/12`, 400 wide, `space/24` padding; the title (`type/section`), the body, then
 * Cancel (secondary) and the confirm button (primary, or the filled red `Type=danger`), right-aligned.
 *
 * Modal: `aria-modal`, labelled by the title and described by the body; focus is trapped and returns
 * to where it came from on close; `Esc` cancels; a click on the scrim does nothing. Focus starts on
 * Cancel in a destructive dialog, on the confirm button otherwise. Built on Base UI `AlertDialog`
 * (destructive) and `Dialog`; screens use this component.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  tone = 'default',
  onConfirm,
  onCancel,
  unavailable,
  trigger,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  returnFocus,
}: Props) {
  const noteId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [openState, setOpenState] = useState(defaultOpen);
  const [pending, setPending] = useState(false);
  const open = openProp ?? openState;
  const danger = tone === 'danger';

  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };

  const confirm = async () => {
    if (pending || unavailable) return;
    const result: unknown = onConfirm();
    // Any thenable counts, not only a native `Promise` (a query client's or another realm's promise).
    if (!isThenable(result)) {
      setOpen(false);
      return;
    }
    setPending(true);
    try {
      await result;
      setOpen(false);
    } catch {
      // Stays open: the caller reports why, and the person can retry or cancel.
    } finally {
      setPending(false);
    }
  };

  const cancel = () => {
    if (pending) return;
    onCancel?.();
    setOpen(false);
  };

  // The alert dialog is the destructive one; both share every part and differ only in role and dismissal.
  const Parts = danger ? AlertDialog : Dialog;

  return (
    <Parts.Root
      open={open}
      onOpenChange={(next, details) => {
        // A running action can't be cancelled from here; it settles first.
        if (!next && pending) {
          details.cancel();
          return;
        }
        if (!next) onCancel?.();
        setOpen(next);
      }}
      // The scrim never closes a dialog (tokens.md `overlay/scrim`); `AlertDialog` already ignores it.
      {...(danger ? {} : { disablePointerDismissal: true })}
    >
      {trigger && <Parts.Trigger render={trigger} />}
      <Parts.Portal>
        {/* `forceRender`: opened over a drawer or another dialog, it still dims what is under it. */}
        <Parts.Backdrop forceRender className={scrimClass} />
        <Parts.Popup
          // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
          aria-modal="true"
          initialFocus={danger ? cancelRef : confirmRef}
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-12 p-16',
            // A long name wraps, and what is taller than the window scrolls, so both buttons stay reachable.
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto wrap-anywhere',
          )}
        >
          <Parts.Title className="text-section text-text-primary">{title}</Parts.Title>
          <Parts.Description render={<div />} className="mt-8 text-reading text-text-secondary">
            {children}
          </Parts.Description>
          {/* Why the action is off, on a line of its own: beside the buttons it would be squeezed. */}
          {unavailable && (
            <p id={noteId} className="mt-12 text-small text-text-tertiary">
              {unavailable}
            </p>
          )}
          <div className="mt-16 flex justify-end">
            <div className="flex max-w-full flex-wrap items-center justify-end gap-x-8 gap-y-20">
              <Button ref={cancelRef} variant="secondary" aria-disabled={pending || undefined} onClick={cancel}>
                Cancel
              </Button>
              <Button
                ref={confirmRef}
                className="max-w-full"
                variant={danger ? 'danger' : 'primary'}
                aria-disabled={pending || unavailable ? true : undefined}
                aria-busy={pending || undefined}
                aria-describedby={unavailable ? noteId : undefined}
                onClick={confirm}
              >
                {/* A verb with a long name in it is cut short; the title above says it in full. */}
                <span className="min-w-0 truncate">{confirmLabel}</span>
              </Button>
            </div>
          </div>
        </Parts.Popup>
      </Parts.Portal>
    </Parts.Root>
  );
}
