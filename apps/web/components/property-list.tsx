'use client';

/**
 * The properties of a thing (components.md, `property-list`): a description list of quiet rows, each value a button
 * that opens a picker. The issue page, a project's overview and an initiative's page share it.
 *
 * From 768 px the rows are 32 px, the name in a column of its own. On a phone they become a wrap of chips, the value
 * only (the name stays for assistive technology), so the text of the page isn't pushed below the fold by its
 * properties.
 */
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useAriaKeyShortcuts } from '../lib/shortcuts/hooks';

/** The card the list sits in beside the page's text, from 1024 px (the issue page, the overview, an initiative). */
export const propertyCardClass =
  'lg:col-start-2 lg:row-start-1 lg:self-start lg:rounded-12 lg:border lg:border-transparent lg:bg-surface-raised lg:p-8 lg:shadow-card';

/**
 * A page with the properties beside it: the main column up to 760 and the 301 px card, one column below 1024. The two
 * are centred together, so a wide window leaves no gap between the text and its properties.
 */
export const detailGridClass =
  'grid w-full grid-cols-1 gap-x-20 gap-y-16 p-16 max-md:gap-y-12 lg:grid-cols-[minmax(0,760px)_301px] lg:justify-center';

/** One block of the main column. */
export const detailColumnClass = 'lg:col-start-1 lg:w-full';

export function PropertyList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <dl className={cx('flex flex-col gap-2 max-md:flex-row max-md:flex-wrap max-md:gap-8', className)}>{children}</dl>
  );
}

const rowClass = 'flex min-h-menu-item items-center gap-8 max-md:min-h-40 max-md:max-w-full max-md:gap-0';
const phoneChip = 'max-md:rounded-full max-md:bg-surface-chip';
const nameClass = 'w-88 shrink-0 pl-8 text-small-medium text-text-tertiary max-md:sr-only';

export function PropertyRow({
  name,
  bare,
  children,
}: {
  name: string;
  /** On a phone, no chip around the value: it draws chips of its own (the labels). */
  bare?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx(rowClass, !bare && phoneChip)}>
      <dt className={nameClass}>{name}</dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
}

/** What tells a value apart from its neighbours once the names are hidden: "Due Dec 12", "By Ada". Phones only. */
export function PhonePrefix({ children }: { children: ReactNode }) {
  return <span className="shrink-0 text-text-tertiary md:hidden">{children}</span>;
}

const valueLayout =
  'flex min-h-menu-item w-full min-w-0 items-center gap-8 rounded-8 px-8 py-4 text-left text-body max-md:min-h-40 max-md:rounded-full max-md:px-12';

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
