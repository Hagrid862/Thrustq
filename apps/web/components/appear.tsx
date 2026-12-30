import { Presence } from '@lurtia/lurt';
import { type ReactElement, type ReactNode, useState } from 'react';
import { cx } from '../lib/cx';

type Props = {
  /** The element, with one of Lurt's `motion-*` classes, or nothing. It must take a `ref` and `data-*` attributes. */
  children: ReactElement<Record<string, unknown>> | null | false | undefined;
};

/**
 * Draws its child with the motion of its class when it comes, and keeps the last one drawn, `inert`, until it has left.
 * Lurt's `Presence` for the common `condition && <div>`. What is there on the first render is simply there.
 */
export function Appear({ children }: Props) {
  return <Presence present={Boolean(children)}>{children || <span />}</Presence>;
}

/**
 * The items, with those taken off kept where they were (`item` is `undefined`), so that each can leave with its motion:
 * draw every entry in an `Appear` under its `key`.
 */
export function useLeaving<Item>(items: readonly Item[], keyOf: (item: Item) => string) {
  const [keys, setKeys] = useState(() => items.map(keyOf));
  const added = items.map(keyOf).filter((key) => !keys.includes(key));
  if (added.length > 0) setKeys([...keys, ...added]);
  const byKey = new Map(items.map((item) => [keyOf(item), item]));
  return keys.map((key) => ({ key, item: byKey.get(key) }));
}

/**
 * Something that folds open under what is above it and closes again. The space around it belongs in `className`
 * (`pt-2`), not in a parent's gap, so that it folds too. At rest nothing is clipped, a list that hangs below included.
 */
export function Fold({
  children,
  className,
  outer,
}: {
  children: ReactNode;
  className?: string;
  /** In a parent that does have a gap: the negative margin that takes it back (`-mt-4`, with `pt-4` inside). */
  outer?: string;
}) {
  return (
    <Appear>
      {children ? (
        <div className={cx('motion-fold motion-fold-bleed grid-cols-1 [--fold-bleed:100vmax]', outer)}>
          <div>
            <div className={cx(className)}>{children}</div>
          </div>
        </div>
      ) : null}
    </Appear>
  );
}
