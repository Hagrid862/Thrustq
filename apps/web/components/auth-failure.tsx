import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { EmptyGlyph } from './empty-glyph';

/** The one way on from a dead end: a primary button (or a link that looks like it) as wide as the column. */
export const deadEndAction = 'h-button min-h-input w-full px-12 max-lg:h-44';

/**
 * A dead end (a link that doesn't work, an invitation that can't be used, a page that isn't there): the glyph of the
 * empty states, then the heading and the one way on, left-aligned in the auth column like every other step.
 */
export function AuthFailure({
  icon,
  footnote = true,
  children,
}: {
  icon: TablerIcon;
  /** `false` where the screen's footer line says nothing about this state: `AuthLayout` leaves it out. */
  footnote?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-auth-no-footnote={footnote ? undefined : true} className="flex flex-col gap-24">
      <span className="self-start">
        <EmptyGlyph icon={icon} />
      </span>
      {children}
    </div>
  );
}
