'use client';

/**
 * The properties of a thing (components.md, `property-list`): a description list of quiet rows, each value a button
 * that opens a picker. The issue page, a project's overview and an initiative's page share it.
 *
 * The name has a column of its own at every width. The rows are 32 px, 36 on a phone, in one card: beside the page's
 * text from 1024 px, above it below that. On a phone the card is one "Properties" row, a summary of the values, that
 * opens the list, so the description is on the first screen.
 */
import { IconChevronDown } from '@tabler/icons-react';
import { type ButtonHTMLAttributes, type ReactNode, useId, useState } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useAriaKeyShortcuts } from '../lib/shortcuts/hooks';
import { usePhone } from '../lib/use-phone';
import { Icon } from './icon';

/** The card the list sits in: above the page's text, and beside it from 1024 px (issue, overview, initiative). */
export const propertyCardClass =
  'rounded-12 border border-transparent bg-surface-raised p-8 shadow-card lg:col-start-2 lg:row-start-1 lg:self-start';

/**
 * A page with the properties beside it: the main column up to 760 and the 301 px card, one column below 1024. The two
 * are centred together, so a wide window leaves no gap between the text and its properties.
 */
export const detailGridClass =
  'grid w-full grid-cols-1 gap-x-20 gap-y-16 p-16 max-md:gap-y-12 lg:grid-cols-[minmax(0,760px)_301px] lg:justify-center';

/** One block of the main column. */
export const detailColumnClass = 'lg:col-start-1 lg:w-full';

type PropertyListProps = {
  children: ReactNode;
  className?: string;
  /** What the closed "Properties" row of a phone says: a few values, on one line. */
  summary?: ReactNode;
  /** Whether a phone shows the list. Leave out to let the row keep it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function PropertyList({ children, className, summary, open: openProp, onOpenChange }: PropertyListProps) {
  const phone = usePhone();
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const id = useId();
  return (
    <>
      {phone && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            setOpenState(!open);
            onOpenChange?.(!open);
          }}
          className="flex min-h-36 w-full min-w-0 cursor-pointer items-center gap-8 rounded-8 pr-8 text-left text-body text-text-primary -outline-offset-2 hover:bg-surface-chip-hover"
        >
          <span className="shrink-0 pl-8 text-small-medium text-text-secondary">Properties</span>
          <span className="flex min-w-0 flex-1 items-center gap-12 overflow-hidden pl-8">{!open && summary}</span>
          <Icon as={IconChevronDown} className={cx('shrink-0 text-text-secondary', open && 'rotate-180')} />
        </button>
      )}
      <dl id={id} hidden={phone && !open} className={cx('flex flex-col gap-2 [&[hidden]]:hidden', className)}>
        {children}
      </dl>
    </>
  );
}

const rowClass = 'flex min-h-menu-item items-center gap-8 max-md:min-h-36';
const nameClass = 'w-88 shrink-0 pl-8 text-small-medium text-text-secondary';

export function PropertyRow({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={rowClass}>
      <dt className={nameClass}>{name}</dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
}

const valueLayout =
  'flex min-h-menu-item w-full min-w-0 items-center gap-8 rounded-8 px-8 py-4 text-left text-body max-md:min-h-36';

const valueButtonClass = cx(
  valueLayout,
  'cursor-pointer -outline-offset-2 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-chip-hover hover:duration-(--motion-hover-in) aria-expanded:bg-surface-selected disabled:cursor-default disabled:text-text-disabled disabled:hover:bg-transparent',
);

/** A value that can't be changed here: the same place as a button's, without its hover. */
export function ValueText({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx(valueLayout, className ?? 'text-text-primary')}>{children}</span>;
}

type ValueButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  name: string;
  /** What the value says, for the button's name: "Status: In Progress". */
  text: string;
  muted?: boolean;
  /** The key that opens the picker, when it has one. */
  shortcut?: ShortcutId;
};

/**
 * The value of an editable row, a button that opens its picker. The picker adds `aria-expanded` and the ref; the name
 * carries the property too, because the visible text is only the value.
 */
export function ValueButton({ name, text, muted, shortcut, children, className, ...rest }: ValueButtonProps) {
  const keyShortcuts = useAriaKeyShortcuts(shortcut);
  return (
    <button
      type="button"
      aria-label={`${name}: ${text}`}
      aria-haspopup="dialog"
      aria-keyshortcuts={keyShortcuts}
      className={cx(valueButtonClass, muted ? 'text-text-tertiary' : 'text-text-primary', className)}
      {...rest}
    >
      {children}
    </button>
  );
}
