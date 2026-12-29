import { Presence } from '@lurtia/lurt';
import type { ReactElement, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { useEverPresent } from '../lib/use-ever-present';
import { Appear } from './appear';

/** How many there are, in a pill, as in the header of a list's group. */
export function CountPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-6 min-w-7 shrink-0 items-center justify-center rounded-full bg-neutral-soft px-2 text-small-medium text-text-primary tabular-nums">
      {children}
    </span>
  );
}

type HeaderProps = {
  /** The id of the heading, for the block's `aria-labelledby`. */
  id: string;
  /** Left out while the block is empty: its buttons then stand alone, with no bar around them. */
  title?: string;
  /** After the title: a `CountPill`. */
  count?: ReactNode;
  /** The block's buttons, at the end of the bar. */
  children?: ReactNode;
};

/**
 * The head of a block of the issue page: a filled bar like the header of a list's group, with the heading, its count and
 * the block's buttons. It is one element with a title or without, so a button in it is not made anew when the first row
 * of the block arrives.
 */
export function BlockHeader({ id, title, count, children }: HeaderProps) {
  return (
    <div
      className={cx(
        'flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg py-0.5 motion-state max-md:min-h-11 max-md:py-1',
        title !== undefined && 'bg-surface-group-header pr-1 pl-3',
      )}
    >
      <Appear>
        {title !== undefined && (
          // As tall as the bar inside its padding, so the line keeps its place when the buttons wrap under it.
          <div className="flex h-8 items-center gap-2 motion-fade max-md:h-9">
            <h2 id={id} className="m-0 text-body-medium font-semibold text-text-primary">
              {title}
            </h2>
            {count}
          </div>
        )}
      </Appear>
      {children}
    </div>
  );
}

type ListProps<T> = {
  /** Must keep its identity while it doesn't change (`useEverPresent`). */
  items: readonly T[];
  keyOf: (item: T) => string;
  /** One element: what a row draws. */
  children: (item: T) => ReactElement;
  className?: string;
};

/** A list whose rows open as they arrive and fold away as they leave. What is there at first is simply there. */
export function FoldList<T>({ items, keyOf, children, className }: ListProps<T>) {
  const entries = useEverPresent(items, keyOf);
  if (entries.length === 0) return null;
  return (
    <ul className={cx('m-0 flex list-none flex-col p-0', className)}>
      {entries.map(({ key, item, present, added }) => (
        <Presence key={key} present={present} appear={added}>
          <li className="motion-fold">{children(item)}</li>
        </Presence>
      ))}
    </ul>
  );
}

/** A row of a block that links to an issue: as tall and as round as a row of a list. */
export const blockRowClass = 'flex h-menu-item items-center gap-2 rounded-lg px-2 text-body max-md:h-11';
