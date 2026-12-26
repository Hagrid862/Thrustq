'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconClock } from '@tabler/icons-react';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { timeChoices, timeLabel } from '../lib/inbox/times';
import { localDay } from '../lib/issue/due-date';
import { Button } from './button';
import { DateInput, fieldButtonClass } from './date-picker';
import { Icon } from './icon';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Picker, type PickerItem } from './picker';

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

/** Every half hour; any other time is typed. */
const HALF_HOURS = Array.from({ length: 48 }, (_, index) => timeItem(Math.floor(index / 2), index % 2 === 0 ? 0 : 30));

function timeItem(hours: number, minutes: number): PickerItem {
  const value = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  return { value, label: value };
}

/** "14:15", "1415", "9", "3pm". */
function typedTime(query: string): PickerItem[] {
  const match = /^(\d{1,2})(?:[:.]?(\d{2}))? ?(am|pm)?$/i.exec(query);
  if (!match) return [];
  const [, typed, minutes = '0', half] = match;
  let hours = Number(typed);
  if (half) {
    if (hours < 1 || hours > 12) return [];
    hours = (hours % 12) + (half.toLowerCase() === 'pm' ? 12 : 0);
  }
  return hours < 24 && Number(minutes) < 60 ? [timeItem(hours, Number(minutes))] : [];
}

function Choices({ onPick, onClose, current }: Pick<TimeChoiceDialogProps, 'onPick' | 'onClose' | 'current'>) {
  const [now] = useState(() => new Date());
  const [day, setDay] = useState<string | null>(null);
  const [time, setTime] = useState('09:00');
  const at = day === null ? null : new Date(`${day}T${time}`);
  const valid = at !== null && at.getTime() > Date.now();
  const pick = (chosen: Date) => {
    onPick(chosen);
    onClose();
  };
  return (
    <div className="mt-12 flex flex-col gap-4">
      {/* Each ready time is a filled row at rest, so it reads as something to press. */}
      <div className="flex flex-col gap-4">
        {timeChoices(now).map((choice) => (
          <button
            key={choice.id}
            type="button"
            className="flex h-36 w-full shrink-0 cursor-default select-none items-center justify-between gap-12 rounded-8 bg-surface-chip px-12 text-left text-body text-text-primary outline-none transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-chip-button-hover hover:duration-(--motion-hover-in) focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:-outline-offset-2 focus-visible:outline-solid max-md:h-44"
            onClick={() => pick(choice.at)}
          >
            <span>{choice.label}</span>
            {/* Tertiary text would drop under 4.5:1 on the hover fill. */}
            <span className="text-small text-text-secondary">{timeLabel(choice.at, now)}</span>
          </button>
        ))}
      </div>
      <form
        className="mt-8 flex flex-col gap-16"
        onSubmit={(event) => {
          event.preventDefault();
          if (at && valid) pick(at);
        }}
      >
        <div className="flex items-center gap-8">
          <DateInput
            label="Date"
            empty="Pick a date"
            min={localDay(now.getTime())}
            value={day}
            onChange={setDay}
            className="flex-1"
          />
          <Picker
            label="Time"
            placeholder="Type a time: 14:15, 3pm…"
            items={HALF_HOURS}
            search={typedTime}
            value={time}
            onValueChange={(next) => next !== null && setTime(next)}
            trigger={
              <button type="button" aria-label={`Time: ${time}`} className={cx(fieldButtonClass, 'w-112 tabular-nums')}>
                <Icon as={IconClock} className="shrink-0 text-text-secondary" />
                {time}
              </button>
            }
          />
        </div>
        <div className="flex items-center justify-end gap-8">
          {current && (
            <span className="mr-auto flex min-w-0 flex-wrap items-center gap-x-8">
              <span className="text-small text-text-tertiary">Now {timeLabel(new Date(current.at), now)}</span>
              <Button
                type="button"
                variant="text"
                size="small"
                className="-ml-6"
                onClick={() => {
                  current.remove();
                  onClose();
                }}
              >
                {current.removeLabel}
              </Button>
            </span>
          )}
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" aria-disabled={!valid || undefined}>
            Set
          </Button>
        </div>
      </form>
    </div>
  );
}
