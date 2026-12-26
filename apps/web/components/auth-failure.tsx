import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { EmptyGlyph } from './empty-glyph';

/** The one way on from a dead end: a primary button (or a link that looks like it) as wide as the column. */
export const deadEndAction = 'h-button min-h-input w-full px-12 max-lg:h-44';

/**
 * A dead end (a link that doesn't work, an invitation that can't be used, a page that isn't there): the glyph of the
 * empty states, the heading and the one way on, centred. `AuthLayout` sees `data-auth-failure` and drops the marketing
 * panel, so nothing competes with the way out.
 */
export function AuthFailure({ icon, children }: { icon: TablerIcon; children: ReactNode }) {
  return (
    <div data-auth-failure className="flex flex-col items-center gap-24 text-center">
      <EmptyGlyph icon={icon} />
      {children}
    </div>
  );
}
