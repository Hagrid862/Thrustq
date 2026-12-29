import { cx } from '../lib/cx';
import { Appear } from './appear';

type Props = {
  message: string | null;
  /**
   * Hang it under the field (whose box is `relative`) without taking room: the line comes and goes with focus, and
   * nothing may move under a pointer that is about to press it. So that it lies on nothing either, the box keeps a
   * margin below: with the page's gap, at least the line's 16 px and the caller's offset.
   */
  below?: boolean;
  className?: string;
};

/** The line at a field that can't take text yet (`useNotReady`). It is announced there, so it is no live region. */
export function NotReadyLine({ message, below, className }: Props) {
  return (
    <Appear>
      {message ? (
        <p
          className={cx(
            'text-small text-text-secondary motion-fade',
            below && 'pointer-events-none absolute inset-x-0 top-full px-2',
            className,
          )}
        >
          {message}
        </p>
      ) : null}
    </Appear>
  );
}
