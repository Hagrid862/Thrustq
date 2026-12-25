'use client';

import { Dialog } from '@base-ui/react/dialog';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { timeChoices, timeLabel, toLocalInput } from '../lib/inbox/times';
import { Button } from './button';
import { levelThree, modalMotion, overlayItemClass, scrimClass } from './overlay';

export type TimeChoiceDialogProps = {
  /** What is being timed: "Snooze until", "Remind me". */
  title: string;
  open: boolean;
  onClose: () => void;
  onPick: (at: Date) => void;
  /** The time there is now, with what removes it ("Remove reminder", "Unsnooze"). */
  current?: { at: string; removeLabel: string; remove: () => void };
};

/**
 * Picks a time for a snooze or a reminder (#704): a few ready ones, each saying when it is, or a day and time of the
 * person's own. A choice applies at once and closes; `Esc` closes without one.
 */
export function TimeChoiceDialog({ title, open, onClose, onPick, current }: TimeChoiceDialogProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-12 p-16',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto',
          )}
        >
          <Dialog.Title className="text-section text-text-primary">{title}</Dialog.Title>
          {/* Made anew each time it opens, so the ready times are counted from then. */}
          <Choices onPick={onPick} onClose={onClose} current={current} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Choices({ onPick, onClose, current }: Pick<TimeChoiceDialogProps, 'onPick' | 'onClose' | 'current'>) {
  const [now] = useState(() => new Date());
  const [own, setOwn] = useState('');
  const at = own === '' ? null : new Date(own);
  const valid = at !== null && at.getTime() > Date.now();
  const pick = (time: Date) => {
    onPick(time);
    onClose();
  };
  return (
    <div className="mt-12 flex flex-col gap-4">
      {/* The rows' padding hangs outside, so their text lines up with the title and the date field. */}
      <div className="-mx-8 flex flex-col">
        {timeChoices(now).map((choice) => (
          <button
            key={choice.id}
            type="button"
            // The picker's row; a real button also shows its ring for the keyboard.
            className={cx(
              overlayItemClass,
              'w-full shrink-0 justify-between gap-12 text-left focus-visible:bg-surface-overlay-hover focus-visible:outline-1 focus-visible:outline-accent-focus focus-visible:-outline-offset-1 focus-visible:outline-solid',
            )}
            onClick={() => pick(choice.at)}
          >
            <span>{choice.label}</span>
            <span className="text-small text-text-tertiary">{timeLabel(choice.at, now)}</span>
          </button>
        ))}
      </div>
      <form
        className="mt-8 flex items-center gap-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (at && valid) pick(at);
        }}
      >
        <input
          type="datetime-local"
          aria-label="Date and time"
          min={toLocalInput(now)}
          value={own}
          onChange={(event) => setOwn(event.target.value)}
          className="h-input min-w-0 flex-1 rounded-8 border border-border-input bg-surface-raised px-8 text-body text-text-primary max-md:h-44"
        />
        {/* As tall as the field beside it. */}
        <Button type="submit" variant="primary" aria-disabled={!valid || undefined} className="min-h-input max-md:h-44">
          Set
        </Button>
      </form>
      {current && (
        <div className="mt-8 flex items-center justify-between gap-8">
          <span className="text-small text-text-tertiary">Now {timeLabel(new Date(current.at), now)}</span>
          <Button
            variant="text"
            size="small"
            className="-mr-8"
            onClick={() => {
              current.remove();
              onClose();
            }}
          >
            {current.removeLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
