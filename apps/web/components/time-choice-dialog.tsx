'use client';

import { Dialog } from '@base-ui/react/dialog';
import { SheetOnPhonesProvider, TimeField } from '@lurtia/lurt';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { timeChoices, timeLabel, toLocalInput } from '../lib/inbox/times';
import { Button } from './button';
import { DateInput } from './date-input';
import { formDialog, overlayItemClass, scrimClass } from './overlay';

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
        <Dialog.Popup aria-modal="true" className={formDialog}>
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
  const [day, setDay] = useState<Date | null>(null);
  // A day alone means the morning of it, as the ready times do.
  const [time, setTime] = useState('09:00');
  const at = day && time ? new Date(`${toLocalInput(day).slice(0, 10)}T${time}`) : null;
  const valid = at !== null && at.getTime() > Date.now();
  const pick = (moment: Date) => {
    onPick(moment);
    onClose();
  };
  return (
    <div className="mt-3 flex flex-col">
      {/* The rows reach into the padding, so their text stands in line with the title. */}
      <div className="-mx-3.5 flex flex-col">
        {timeChoices(now).map((choice) => (
          <button
            key={choice.id}
            type="button"
            className={cx(overlayItemClass, 'justify-between')}
            onClick={() => pick(choice.at)}
          >
            <span>{choice.label}</span>
            <span className="text-small text-text-tertiary">{timeLabel(choice.at, now)}</span>
          </button>
        ))}
      </div>
      {/* The day has a line of its own: written out ("December 29, 2026") it needs the width. */}
      <form
        noValidate
        className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (at && valid) pick(at);
        }}
      >
        <div className="col-span-2">
          <DateInput aria-label="Date" min={now} value={day} onValueChange={setDay} />
        </div>
        <SheetOnPhonesProvider>
          <TimeField
            size="md"
            locale="en-US"
            aria-label="Time"
            value={time || null}
            onValueChange={(next) => setTime(next ?? '')}
          />
        </SheetOnPhonesProvider>
        <Button type="submit" variant="secondary" aria-disabled={!valid || undefined}>
          Set
        </Button>
      </form>
      {current && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-small text-text-tertiary">Now {timeLabel(new Date(current.at), now)}</span>
          <Button
            variant="text"
            size="small"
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
