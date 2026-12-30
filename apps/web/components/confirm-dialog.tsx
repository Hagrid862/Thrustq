'use client';

import { AlertDialog, AlertDialogContent, AlertDialogTrigger } from '@lurtia/lurt';
import { type ReactElement, type ReactNode, type RefObject, useId, useRef } from 'react';
import { buttonClass } from './button';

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
 * `dialog` (components.md "Feedback", accessibility.md "Dialog"): a confirmation on the scrim, Lurt's `AlertDialog`: the
 * mark of its tone and the title, the body, then Cancel and the confirm button, right-aligned. While the action runs the
 * confirm button spins.
 *
 * Modal: `aria-modal`, labelled by the title and described by the body; focus is trapped and returns
 * to where it came from on close; `Esc` cancels; a click on the scrim does nothing. Focus starts on
 * Cancel in a destructive dialog, on the confirm button otherwise. Screens use this component.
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
  open,
  defaultOpen = false,
  onOpenChange,
  returnFocus,
}: Props) {
  const bodyId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const confirmed = useRef(false);
  const danger = tone === 'danger';

  const confirm = () => {
    if (unavailable) return false;
    const result: unknown = onConfirm();
    // Any thenable counts, not only a native `Promise` (a query client's or another realm's promise).
    if (!isThenable(result)) {
      confirmed.current = true;
      return;
    }
    return Promise.resolve(result).then(
      () => {
        confirmed.current = true;
      },
      // Stays open: the caller reports why, and the person can retry or cancel.
      () => false,
    );
  };

  return (
    <AlertDialog
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(next) => {
        if (!next && !confirmed.current) onCancel?.();
        confirmed.current = false;
        onOpenChange?.(next);
      }}
    >
      {trigger && <AlertDialogTrigger render={trigger} />}
      <AlertDialogContent
        // The destructive one is an alert dialog; both share every part and differ in role, color and first focus.
        {...(danger ? {} : { role: 'dialog', initialFocus: confirmRef })}
        // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
        aria-modal="true"
        tone={danger ? 'danger' : 'neutral'}
        title={title}
        confirmLabel={confirmLabel}
        onConfirm={confirm}
        confirmProps={{ ref: confirmRef, unavailable }}
        // Lurt draws Cancel as text in the accent; here it is the secondary button the app's other dialogs have.
        cancelProps={{ className: buttonClass('secondary') }}
        finalFocus={returnFocus}
        aria-describedby={bodyId}
        sheetOnPhones
        // A long name wraps, and what is taller than the window scrolls, so both buttons stay reachable.
        className="wrap-anywhere"
      >
        {/* Not Lurt's `description`, which is one paragraph: some of these bodies hold a control or a list. */}
        <div id={bodyId} className="text-body-md text-text-secondary">
          {children}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
