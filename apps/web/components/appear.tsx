import { Presence } from '@lurtia/lurt';
import type { ReactElement } from 'react';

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
