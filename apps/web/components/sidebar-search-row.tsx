import { SidebarSearch } from '@lurtia/lurt';
import { useAriaKeyShortcuts } from '../lib/shortcuts/hooks';
import { ShortcutKeys } from './shortcut-keys';

/** "Search issues…" under the workspace menu: Lurt's search pill, a magnifier alone as icons only, with its keycap. */
export function SidebarSearchRow({ onClick }: { onClick: () => void }) {
  const keyShortcuts = useAriaKeyShortcuts('search');
  return (
    // The words fill the pill, so the keycap is at its end. Only their opacity eases: Lurt eases their color too, the
    // button's own inherited, which starts over on every frame and trails the magnifier (as in globals.css).
    <SidebarSearch
      onClick={onClick}
      aria-keyshortcuts={keyShortcuts}
      className="pe-2 *:last:flex-1 *:last:transition-opacity"
    >
      <span className="flex items-center gap-2">
        Search issues…
        <ShortcutKeys shortcut="search" aria-hidden className="ms-auto" />
      </span>
    </SidebarSearch>
  );
}
