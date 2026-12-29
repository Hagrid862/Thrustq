import { cn } from '@lurtia/lurt';
import { buttonClass } from './button';

type Props = { href: string; className?: string };

/**
 * "Skip to content": the first stop of `Tab`, above the window until focused. It lands on the content card, past the
 * sidebar and the header. Slides in as a secondary button in the top left corner.
 */
export function SkipLink({ href, className }: Props) {
  return (
    <a
      href={href}
      className={cn(
        buttonClass('secondary'),
        'fixed top-2 left-2 z-toast not-focus:pointer-events-none not-focus:-translate-y-14 not-focus:opacity-0',
        className,
      )}
    >
      Skip to content
    </a>
  );
}
