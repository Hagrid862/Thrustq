import { cx } from '../lib/cx';
import { Appear } from './appear';

type Props = {
  /** `alert` for what went wrong, `status` for what happened. */
  role?: 'alert' | 'status';
  tone?: 'danger' | 'neutral';
  /** The gap of the column it sits in, which folds with the message instead of opening at once. */
  gap?: 2 | 4;
  /** The message; nothing while there is none. */
  children?: string | false;
};

/**
 * The line under a button that says what happened. Always in the page, so a screen reader announces the message as it
 * appears. It folds open and closed with the space above it, so nothing below jumps.
 */
export function FormMessage({ role = 'alert', tone = 'danger', gap = 4, children }: Props) {
  return (
    <p role={role} className={cx('text-small', gap === 2 ? '-mt-2' : '-mt-4')}>
      <Appear>
        {children ? (
          <span className="motion-fold">
            <span>
              <span
                className={cx(
                  'block',
                  gap === 2 ? 'pt-2' : 'pt-4',
                  tone === 'danger' ? 'text-danger-text' : 'text-text-secondary',
                )}
              >
                {children}
              </span>
            </span>
          </span>
        ) : null}
      </Appear>
    </p>
  );
}
