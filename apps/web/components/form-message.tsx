import { cx } from '../lib/cx';
import { Appear } from './appear';

type Props = {
  /** `alert` for what went wrong, `status` for what happened. */
  role?: 'alert' | 'status';
  tone?: 'danger' | 'neutral';
  /** The message; nothing while there is none. */
  children?: string | false;
};

/**
 * The line under a button that says what happened. Always in the page, so a screen reader announces the message as it
 * appears. It folds open and closed.
 */
export function FormMessage({ role = 'alert', tone = 'danger', children }: Props) {
  return (
    <p role={role} className="text-small empty:hidden">
      <Appear>
        {children ? (
          <span className="motion-fold">
            <span className={cx(tone === 'danger' ? 'text-danger-text' : 'text-text-secondary')}>{children}</span>
          </span>
        ) : null}
      </Appear>
    </p>
  );
}
