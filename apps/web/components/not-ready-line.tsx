import { cx } from '../lib/cx';

/** The line at a field that can't take text yet (`useNotReady`). It is announced there, so it is no live region. */
export function NotReadyLine({ message, className }: { message: string | null; className?: string }) {
  return message ? <p className={cx('text-small text-text-secondary', className)}>{message}</p> : null;
}
