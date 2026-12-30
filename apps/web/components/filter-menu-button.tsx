'use client';

import { IconFilter2 } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { usePhone } from '../lib/use-phone';
import { Button } from './button';
import { IconButton } from './icon-button';

type Props = Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  /** The accessible name; it starts with the visible "Filter" (WCAG 2.5.3). */
  label: string;
};

/**
 * The header's "Filter" where it opens a menu (the Inbox, the projects page): the look of the issue lists'
 * `filter/toggle`, and on a phone a plain icon like the header's other buttons. Hand it to a `DropdownMenu` as its
 * trigger.
 */
export function FilterMenuButton({ label, ...rest }: Props) {
  const phone = usePhone();
  if (phone) {
    // A real 44 px: the 44 px hit area of a smaller button at the header's edge scrolls the page sideways.
    return <IconButton icon={IconFilter2} label={label} size="small" className="size-11" {...rest} />;
  }
  return (
    <Button size="small" icon={IconFilter2} aria-label={label} {...rest}>
      Filter
    </Button>
  );
}
