import { Presence } from '@lurtia/lurt';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { useEverPresent } from '../lib/use-ever-present';

type Props<T> = Omit<ComponentPropsWithRef<'ul'>, 'children'> & {
  /** Must keep its identity while it doesn't change (`useEverPresent`). */
  items: readonly T[];
  keyOf: (item: T) => string;
  /** What a row draws. */
  children: (item: T) => ReactNode;
  /** What a row's `li` takes besides its motion: a key handler, `data-row`. */
  rowProps?: (item: T) => ComponentPropsWithRef<'li'> & { 'data-row'?: string };
};

/** One row. It takes what `Presence` gives it: the ref, `inert` and where the motion is. */
function FoldRow({ className, children, ...rest }: ComponentPropsWithRef<'li'>) {
  return (
    <li {...rest} className={cx('motion-fold motion-fold-bleed', className)}>
      <div>{children}</div>
    </li>
  );
}

/**
 * A list whose rows open as they arrive and fold away as they leave. What is there at first is simply there. A row that
 * is leaving keeps the item it last had and is `inert`. It draws nothing until there has been a row, and a list whose last
 * row has left is no list to a screen reader.
 */
export function FoldList<T>({ items, keyOf, children, rowProps, className, ...rest }: Props<T>) {
  const entries = useEverPresent(items, keyOf);
  if (entries.length === 0) return null;
  return (
    <ul
      aria-hidden={entries.some((entry) => entry.present) ? undefined : true}
      className={cx('flex flex-col', className)}
      {...rest}
    >
      {entries.map(({ key, item, present, added }) => (
        <Presence key={key} present={present} appear={added}>
          {/* The row's shadows show while it rests; only what is moving is clipped. */}
          <FoldRow {...rowProps?.(item)}>{children(item)}</FoldRow>
        </Presence>
      ))}
    </ul>
  );
}
