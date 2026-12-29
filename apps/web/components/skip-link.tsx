import { cx } from '../lib/cx';
import { buttonClass } from './button';

type Props = { href: string; className?: string };

/**
 * "Skip to content": the first stop of `Tab`, hidden until focused. It lands on the content card, past the
 * sidebar and the header. Drawn as a level-3 secondary button in the top left corner.
 */
export function SkipLink({ href, className }: Props) {
  return (
    <a
      href={href}
      className={cx(
        buttonClass('secondary'),
        'sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-toast',
        className,
      )}
    >
      Skip to content
    </a>
  );
}
