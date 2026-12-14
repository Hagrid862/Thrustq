import { cx } from '../lib/cx';
import { buttonBase } from './button';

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
        buttonBase,
        'sr-only h-button px-12 focus:not-sr-only focus:fixed focus:top-8 focus:left-8 focus:z-50',
        'border border-border-strong bg-surface-overlay text-text-primary shadow-overlay',
        className,
      )}
    >
      Skip to content
    </a>
  );
}
