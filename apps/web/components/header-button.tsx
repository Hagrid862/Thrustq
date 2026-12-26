import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { Button, type ButtonVariant } from './button';

/**
 * On a phone every action of a header is a 44 px ghost icon, as Search and Create issue are: no fill, no shadow, no
 * words on screen. The label stays in the button, so its accessible name doesn't change.
 */
export const headerActionOnPhone =
  'max-md:size-44 max-md:border-0! max-md:bg-transparent! max-md:p-0! max-md:shadow-none! max-md:hover:bg-surface-hover! max-md:active:bg-surface-overlay-pressed! max-md:not-aria-disabled:text-text-secondary! max-md:aria-disabled:text-text-disabled!';

type Props = Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  /** The label: a verb-first action ("Create token"). */
  children: string;
  icon: TablerIcon;
  variant?: ButtonVariant;
};

/**
 * The header's "Filter" and "Display" on a phone: as big as its other actions, 44 px tall, with the icon (and a count) in
 * the middle.
 */
export const headerToggleOnPhone = 'max-md:h-44 max-md:min-w-40 max-md:justify-center max-md:pr-0! max-md:pl-0!';

/** A labeled action of a page's header (layout.md, "Header contents"): the primary one by default. */
export function HeaderButton({ children, icon, variant = 'primary', className, ...rest }: Props) {
  return (
    <Button variant={variant} icon={icon} className={cx(headerActionOnPhone, className)} {...rest}>
      <span className="max-md:sr-only">{children}</span>
    </Button>
  );
}

/** The text buttons inside a page are touch targets on a phone: at least 36 tall. */
export const tallButtonsOnPhone = 'max-md:[&_:is(.h-button,.h-button-sm)]:min-h-36';
