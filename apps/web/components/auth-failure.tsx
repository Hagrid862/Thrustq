import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { EmptyGlyph } from './empty-glyph';

/**
 * A dead end of an auth screen (a link that doesn't work, an invitation that can't be used): the glyph of the empty
 * states, the heading and the one way on, centred. `AuthLayout` sees `data-auth-failure` and drops the marketing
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
