import { Presence } from '@lurtia/lurt';
import type { ReactElement, ReactNode } from 'react';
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
 * Something that folds open under what is above it and closes again. The space around it belongs in `className`
 * (`pt-2`), not in a parent's gap, so that it folds too. At rest nothing is clipped, a list that hangs below included.
 */
export function Fold({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Appear>
      {children ? (
        <div className="motion-fold motion-fold-bleed grid-cols-1 [--fold-bleed:100vmax]">
          <div>
            <div className={cx(className)}>{children}</div>
          </div>
        </div>
      ) : null}
    </Appear>
  );
}
